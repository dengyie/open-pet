"use strict"

const assert = require("node:assert/strict")
const fs = require("node:fs")
const { createServer } = require("node:http")
const os = require("node:os")
const path = require("node:path")
const { test } = require("node:test")
const { createParser } = require("eventsource-parser")

function parseSseEvents(text) {
	const events = []
	createParser({
		onEvent: (event) => {
			events.push({ event: event.event, data: JSON.parse(event.data) })
		},
	}).feed(text)
	return events
}

test("Wave 5 Fix 1: AI config and behavior saves serialize through mutationCoordinator without racing PATCH /settings or leaking deferredEvents", async (t) => {
	const fsPromises = require("node:fs/promises")
	const tmpDir = await fsPromises.mkdtemp(path.join(os.tmpdir(), "openpet-wave5-coord-"))
	t.after(() => fsPromises.rm(tmpDir, { recursive: true, force: true }))

	const [
		{ createSettingsStore },
		{ createSettingsMutationCoordinator, createSettingsMutationAuthority, registerSettingsRoutes },
		{ createAiDomain },
		{ createEmptyState },
		{ createRouter },
		middleware,
		{ registerAiRuntimeRoutes },
	] = await Promise.all([
		import("../../services/backend/domains/settings.js"),
		import("../../services/backend/routes/settings.js"),
		import("../../services/backend/domains/ai/core.js"),
		import("../../services/backend/domains/ai/talk-store.js"),
		import("../../services/backend/http/router.js"),
		import("../../services/backend/http/middleware.js"),
		import("../../services/backend/routes/ai-runtime.js"),
	])

	const store = createSettingsStore({ file: path.join(tmpDir, "settings.json") })
	const emitted = []
	const emit = (name, payload) => emitted.push({ name, payload })
	const coordinator = createSettingsMutationCoordinator({ emit })
	const authority = createSettingsMutationAuthority({ store, coordinator })

	const hostEntered = Promise.withResolvers()
	const releaseHost = Promise.withResolvers()
	let failHost = false

	let talkState = createEmptyState()
	const domain = createAiDomain({
		settings: store,
		mutationAuthority: authority,
		mutationCoordinator: coordinator,
		emit,
		secrets: { get: () => "test-key" },
		repository: {
			loadState: () => structuredClone(talkState),
			commitState: (next) => { talkState = structuredClone(next) },
		},
		getActivePetPack: async () => ({ manifest: { id: "cat", displayName: "Cat", actions: [] } }),
	})

	const router = createRouter({ basePath: "/api/v1" })
	router.use(middleware.requestId())
	router.use(middleware.errorBoundary())
	router.use(middleware.bearerAuth({ getSessionToken: () => "session" }))
	router.use(middleware.jsonBody())
	registerSettingsRoutes({
		router,
		store,
		emit,
		mutationCoordinator: coordinator,
		mutationAuthority: authority,
		awaitHostApply: async () => {
			hostEntered.resolve()
			await releaseHost.promise
			if (failHost) throw new Error("host rejected")
		},
	})
	registerAiRuntimeRoutes(router, { getDomain: () => domain })

	const server = createServer((req, res) => void router.handle(req, res))
	await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve))
	t.after(async () => {
		await domain.dispose()
		server.closeAllConnections()
		await new Promise((resolve) => server.close(resolve))
	})

	const baseUrl = `http://127.0.0.1:${server.address().port}/api/v1`
	const request = (route, method, body) => fetch(`${baseUrl}${route}`, {
		method,
		headers: { authorization: "Bearer session", "content-type": "application/json" },
		body: JSON.stringify(body),
	})

	// Start PATCH /settings which pauses inside awaitHostApply while holding activeHttp.deferredEvents
	const settingsPatch = request("/settings", "PATCH", { ifVersion: 0, patch: { scale: 1.5 } })
	await hostEntered.promise

	// Fire concurrent AI config & behavior saves while PATCH /settings is mid-flight
	const aiConfigPatch = request("/ai/config", "PATCH", { model: "gpt-4.1-mini" })
	const aiBehaviorPatch = request("/ai/behavior", "PATCH", { enabled: true, cooldownMs: 2500 })

	// Release PATCH /settings
	releaseHost.resolve()

	const [settingsRes, aiConfigRes, aiBehaviorRes] = await Promise.all([settingsPatch, aiConfigPatch, aiBehaviorPatch])
	assert.equal(settingsRes.status, 200)
	assert.equal(aiConfigRes.status, 200)
	assert.equal(aiBehaviorRes.status, 200)

	const aiConfigBody = await aiConfigRes.json()
	const aiBehaviorBody = await aiBehaviorRes.json()
	assert.equal(aiConfigBody.data.model, "gpt-4.1-mini")
	assert.equal(aiBehaviorBody.data.enabled, true)
	assert.equal(aiBehaviorBody.data.cooldownMs, 2500)

	const finalSettings = store.read()
	assert.equal(finalSettings.values.scale, 1.5)
	assert.equal(finalSettings.values.ai.model, "gpt-4.1-mini")
	assert.equal(finalSettings.values.ai.behavior.enabled, true)
	assert.equal(finalSettings.values.ai.behavior.cooldownMs, 2500)

	// The first settings.changed event (from PATCH /settings) must NOT contain "ai"
	const firstChanged = emitted.find((entry) => entry.name === "settings.changed")
	assert.ok(firstChanged)
	assert.deepEqual(firstChanged.payload.paths, ["scale"])
	assert.equal(emitted.filter((entry) => entry.name === "settings.changed").length, 3)
})

test("Wave 5 Fix 2: completeStructuredTool and saveConfig(hatchPet) enforce assertProviderBaseUrl and streamComplete tracks replyBytes incrementally", async () => {
	const { createAiService } = await import("../../services/backend/domains/ai/provider.js")

	let current = {
		ai: {
			enabled: true,
			provider: "openai-compatible",
			baseUrl: "https://api.openai.com/v1",
			model: "gpt-4o-mini",
		},
	}
	const settingsService = {
		get: () => structuredClone(current),
		save: (next) => { current = structuredClone(next); return current },
		update: (updater) => { current = structuredClone(updater(structuredClone(current))); return current },
	}

	let fetchCalls = 0
	const service = createAiService({
		settingsService,
		secretService: { getSecretValue: () => "sk-test" },
		fetchImpl: async () => {
			fetchCalls += 1
			const chunks = ["hello", " world", "!"].map((content) => `data: ${JSON.stringify({ choices: [{ delta: { content } }] })}\n\n`).join("")
			return new Response(`${chunks}data: [DONE]\n\n`, { status: 200, headers: { "content-type": "text/event-stream" } })
		},
	})

	// 1. saveConfig rejects invalid hatchPet baseUrl in both override and follow-chat modes
	for (const hatchPet of [
		{ configMode: "override", baseUrl: "ftp://bad.example/v1" },
		{ configMode: "override", baseUrl: "https://user:pass@evil.example/v1" },
		{ configMode: "override", baseUrl: "https://api.example.com/v1?secret=1" },
		{ configMode: "follow-chat", baseUrl: "javascript:alert(1)" },
	]) {
		assert.throws(() => service.saveConfig({ hatchPet }), /Hatch Pet Base URL must/)
	}
	assert.equal(current.ai.hatchPet, undefined)

	// 2. completeStructuredTool rejects invalid baseUrl before fetchImpl is invoked
	const tool = { type: "function", function: { name: "inspect", parameters: { type: "object" } } }
	for (const badUrl of [
		"file:///etc/passwd",
		"ftp://bad.example/v1",
		"https://user:pass@evil.example/v1",
		"https://api.example.com/v1#frag",
		"not-a-url",
	]) {
		await assert.rejects(
			() => service.completeStructuredTool({
				messages: [{ role: "user", content: "hi" }],
				tool,
				configOverride: { provider: "openai-compatible", baseUrl: badUrl, model: "gpt-4o-mini", apiKeyRef: "ai.default" },
			}),
			/Base URL must/
		)
	}
	assert.equal(fetchCalls, 0)

	// 3. streamComplete tracks replyBytes incrementally and enforces replyBytes limit
	const okResult = await service.streamComplete({ messages: [{ role: "user", content: "hi" }] })
	assert.equal(okResult.reply, "hello world!")
	assert.equal(okResult.chunkCount, 3)

	const limitedService = createAiService({
		settingsService,
		secretService: { getSecretValue: () => "sk-test" },
		providerResponseLimits: { replyBytes: 10 },
		fetchImpl: async () => {
			const chunks = ["12345", "67890", "!"].map((content) => `data: ${JSON.stringify({ choices: [{ delta: { content } }] })}\n\n`).join("")
			return new Response(`${chunks}data: [DONE]\n\n`, { status: 200, headers: { "content-type": "text/event-stream" } })
		},
	})
	await assert.rejects(
		() => limitedService.streamComplete({ messages: [{ role: "user", content: "hi" }] }),
		(error) => error.providerCode === "response_too_large"
	)
})

test("Wave 5 Fix 3A: resolvePersonaDraftReferenceImage enforces realpath containment and <= 8 MiB size limit", async (t) => {
	const fsPromises = require("node:fs/promises")
	const tmpDir = await fsPromises.mkdtemp(path.join(os.tmpdir(), "openpet-wave5-refimg-"))
	t.after(() => fsPromises.rm(tmpDir, { recursive: true, force: true }))

	const packRoot = path.join(tmpDir, "pack")
	const outsideDir = path.join(tmpDir, "outside")
	fs.mkdirSync(packRoot, { recursive: true })
	fs.mkdirSync(outsideDir, { recursive: true })

	const outsidePng = path.join(outsideDir, "secret.png")
	const insidePng = path.join(packRoot, "sprite.png")
	const oversizedPng = path.join(packRoot, "huge.png")
	const escapingLink = path.join(packRoot, "escape.png")

	const tinyPngBytes = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10, 1, 2, 3])
	fs.writeFileSync(outsidePng, tinyPngBytes)
	fs.writeFileSync(insidePng, tinyPngBytes)
	// Sparse oversized file (> 8 MiB) to test statSync guard without allocating huge buffers
	const fd = fs.openSync(oversizedPng, "w")
	fs.ftruncateSync(fd, 8 * 1024 * 1024 + 1)
	fs.closeSync(fd)

	let symlinkCreated = false
	try {
		fs.symlinkSync(outsidePng, escapingLink, "file")
		symlinkCreated = true
	} catch {
		// Windows without Developer Mode / symlink privilege may reject file symlinks
	}

	const { createAiTalkService } = await import("../../services/backend/domains/ai/talk.js")
	const { createAiTalkStore, createEmptyState } = await import("../../services/backend/domains/ai/talk-store.js")

	const makeDraftService = (spritesheetPath) => {
		const requests = []
		let state = createEmptyState()
		const store = createAiTalkStore({
			repository: { loadState: () => structuredClone(state), commitState: (next) => { state = structuredClone(next) } },
		})
		const service = createAiTalkService({
			aiService: {
				getConfig: () => ({ enabled: true, behavior: { enabled: false }, memory: { enabled: false } }),
				complete: async (req) => {
					requests.push(req)
					return { reply: JSON.stringify({ tone: "warm" }) }
				},
				completeVision: async (req) => {
					requests.push({ ...req, vision: true })
					return { reply: JSON.stringify({ tone: "warm" }) }
				},
			},
			aiTalkStore: store,
			petPackService: {
				getActivePetPack: () => ({
					rootPath: packRoot,
					manifest: { id: "test-pack", displayName: "Test Pack", spritesheetPath },
				}),
			},
		})
		return { service, requests }
	}

	// Path traversal rejected -> text-only draft
	{
		const { service, requests } = makeDraftService("../outside/secret.png")
		await service.generatePersonaDraft({ instruction: "hello" })
		assert.equal(requests[0].vision, undefined)
		assert.equal(typeof requests[0].messages[1].content, "string")
	}

	// Symlink escaping rootPath rejected -> text-only draft
	if (symlinkCreated) {
		const { service, requests } = makeDraftService("escape.png")
		await service.generatePersonaDraft({ instruction: "hello" })
		assert.equal(requests[0].vision, undefined)
		assert.equal(typeof requests[0].messages[1].content, "string")
	}

	// Oversized file (> 8 MiB) rejected before reading/encoding -> text-only draft
	{
		const { service, requests } = makeDraftService("huge.png")
		await service.generatePersonaDraft({ instruction: "hello" })
		assert.equal(requests[0].vision, undefined)
		assert.equal(typeof requests[0].messages[1].content, "string")
	}

	// Valid contained file <= 8 MiB succeeds -> vision draft with image_url
	{
		const { service, requests } = makeDraftService("sprite.png")
		await service.generatePersonaDraft({ instruction: "hello" })
		assert.equal(requests[0].vision, true)
		assert.equal(Array.isArray(requests[0].messages[1].content), true)
	}
})

test("Wave 5 Fix 3B: dispose() aborts pending memory extraction via AbortSignal so shutdown does not stall", async () => {
	const { createAiTalkService } = await import("../../services/backend/domains/ai/talk.js")
	const { createAiTalkStore, createEmptyState } = await import("../../services/backend/domains/ai/talk-store.js")

	let state = createEmptyState()
	const store = createAiTalkStore({
		repository: { loadState: () => structuredClone(state), commitState: (next) => { state = structuredClone(next) } },
	})

	const extractionStarted = Promise.withResolvers()
	let extractionAborted = false

	const service = createAiTalkService({
		aiService: {
			getConfig: () => ({ enabled: true, behavior: { enabled: false }, memory: { enabled: true } }),
			complete: async ({ requestId, signal }) => {
				if (requestId && requestId.startsWith("memory-")) {
					extractionStarted.resolve(signal)
					return new Promise((_resolve, reject) => {
						signal.addEventListener("abort", () => {
							extractionAborted = true
							reject(new DOMException("Aborted", "AbortError"))
						}, { once: true })
					})
				}
				return { reply: "hi there!" }
			},
		},
		aiTalkStore: store,
		petPackService: {
			getActivePetPack: () => ({ manifest: { id: "cat", displayName: "Cat", actions: [] } }),
		},
	})

	await service.chat({ message: "remember my favorite tea" })
	const extractionSignal = await extractionStarted.promise
	assert.equal(extractionSignal.aborted, false)

	service.dispose()
	assert.equal(extractionSignal.aborted, true)
	await service.flushMemoryJobs()
	assert.equal(extractionAborted, true)
})

test("Wave 5 Fix 3C: talk-store scopes persist() for recordTrace, markMemoriesUsed, and applyMemoryOperations (preserving ai-talk-memory-filter traces)", async (t) => {
	const [
		{ openDatabase },
		{ migrate },
		{ createConversationsRepository },
		{ createAiTalkStore, createEmptyState },
	] = await Promise.all([
		import("../../services/backend/store/db.js"),
		import("../../services/backend/store/migrate.js"),
		import("../../services/backend/store/repositories/conversations.js"),
		import("../../services/backend/domains/ai/talk-store.js"),
	])

	const db = await openDatabase({ file: ":memory:" })
	migrate({ db })
	t.after(() => db.close())

	let rowsRead = 0
	const measuredDb = {
		...db,
		prepare(sql) {
			const stmt = db.prepare(sql)
			return {
				...stmt,
				all(...params) {
					const rows = stmt.all(...params)
					rowsRead += rows.length
					return rows
				},
			}
		},
	}

	const repository = createConversationsRepository({ db: measuredDb })
	const seedState = createEmptyState()
	const sessionId = "control-center:cat"
	seedState.sessions[sessionId] = { id: sessionId, petPackId: "cat" }
	for (let i = 0; i < 10; i += 1) {
		const id = `thread-${i}`
		const key = `${sessionId}:${id}`
		seedState.conversations[key] = { id, sessionId, petPackId: "cat" }
		seedState.messages[key] = Array.from({ length: 50 }, (_, j) => ({ role: "user", content: `msg ${i} ${j}` }))
	}
	repository.commitState(seedState)

	const store = createAiTalkStore({ repository })

	// 1. recordTrace must only touch traces (never scanning the 500 seeded ai_messages)
	rowsRead = 0
	for (let i = 0; i < 205; i += 1) {
		store.recordTrace({
			id: `trace-${String(i).padStart(3, "0")}`,
			type: "ai-talk-chat",
			petPackId: "cat",
			createdAt: new Date(Date.UTC(2026, 0, 1, 0, 0, i)).toISOString(),
		})
	}
	assert.ok(rowsRead <= 215, `recordTrace scanned ${rowsRead} rows instead of staying scoped to traces`)
	const reloadedAfterTraces = createAiTalkStore({ repository })
	assert.equal(reloadedAfterTraces.listTraces({ petPackId: "cat", limit: 300 }).length, 200)

	// 2. applyMemoryOperations with sensitive candidate persists BOTH memories AND ai-talk-memory-filter trace
	const applied = store.applyMemoryOperations({
		petPackId: "cat",
		conversationId: "control-center:cat:main",
		messageIds: ["m1"],
		operations: [
			{ operation: "create", scope: "petPack", text: "Cat loves sunny windows", tags: ["sun"], confidence: 0.9, importance: 0.8 },
			{ operation: "create", scope: "petPack", text: "My api key is sk-secret1234567890", tags: ["secret"] },
		],
	})
	assert.equal(applied.applied.length, 1)
	assert.equal(applied.filtered.length, 1)

	const reloadedAfterMemory = createAiTalkStore({ repository })
	assert.equal(reloadedAfterMemory.listMemories({ petPackId: "cat" }).length, 1)
	const filterTraces = reloadedAfterMemory.listTraces({ petPackId: "cat", type: "ai-talk-memory-filter", limit: 10 })
	assert.equal(filterTraces.length, 1)
	assert.equal(filterTraces[0].filteredMemoryCandidates[0].reason, "sensitive")
	// Total traces across all types remains capped at 200 after pruneTraces()
	assert.equal(reloadedAfterMemory.listTraces({ petPackId: "cat", type: "", limit: 300 }).length, 200)

	// 3. markMemoriesUsed persists ONLY updated memories without scanning messages or traces
	const memId = applied.applied[0].id
	rowsRead = 0
	const used = store.markMemoriesUsed([memId])
	assert.equal(used.updatedCount, 1)
	assert.ok(rowsRead <= 2, `markMemoriesUsed scanned ${rowsRead} rows`)
	const reloadedAfterUsed = createAiTalkStore({ repository })
	assert.equal(reloadedAfterUsed.listMemories({ petPackId: "cat" })[0].useCount, 1)
})

test("Wave 5 Fix 4: image-generation rolls back first-time models.imageGeneration and models.videoGeneration on applyModelConfig failure", async (t) => {
	const fsPromises = require("node:fs/promises")
	const tmpDir = await fsPromises.mkdtemp(path.join(os.tmpdir(), "openpet-wave5-imgrb-"))
	t.after(() => fsPromises.rm(tmpDir, { recursive: true, force: true }))

	const [{ createSettingsStore }, { createAiService }] = await Promise.all([
		import("../../services/backend/domains/settings.js"),
		import("../../services/backend/domains/ai/image-generation.js"),
	])

	const store = createSettingsStore({ file: path.join(tmpDir, "settings.json") })
	const ai = createAiService({
		settings: store,
		secrets: { get: () => "" },
		userDataDir: tmpDir,
		applyModelConfig: async () => { throw new Error("shell apply failed") },
	})

	// Case A: neither models nor models.imageGeneration existed before
	await assert.rejects(() => ai.saveConfig({ model: "gpt-image-2" }), /Shell model configuration/)
	assert.equal(store.read().values.models?.imageGeneration, undefined)

	// Case B: models.imageGeneration exists, first-time models.videoGeneration fails -> videoGeneration removed, imageGeneration preserved
	const aiSuccessThenFail = createAiService({
		settings: store,
		secrets: { get: () => "" },
		userDataDir: tmpDir,
		applyModelConfig: async ({ capability }) => {
			if (capability === "videoGeneration") throw new Error("video apply failed")
		},
	})
	await aiSuccessThenFail.saveConfig({ model: "gpt-image-2" })
	assert.equal(store.read().values.models.imageGeneration.model, "gpt-image-2")

	await assert.rejects(() => aiSuccessThenFail.saveVideoConfig({ model: "grok-imagine-video-1.5" }), /Shell model configuration/)
	assert.equal(store.read().values.models.imageGeneration.model, "gpt-image-2")
	assert.equal(Object.hasOwn(store.read().values.models, "videoGeneration"), false)
})

test("Wave 5 Fix 5: PATCH /ai/behavior/rules/:id allowlists writable rule fields and drops arbitrary client keys", async (t) => {
	const [{ createRouter }, middleware, { registerAiRuntimeRoutes }, { createAiDomain }, { createEmptyState }] = await Promise.all([
		import("../../services/backend/http/router.js"),
		import("../../services/backend/http/middleware.js"),
		import("../../services/backend/routes/ai-runtime.js"),
		import("../../services/backend/domains/ai/core.js"),
		import("../../services/backend/domains/ai/talk-store.js"),
	])

	let settings = { version: 0, values: { ai: { enabled: true, behavior: { enabled: true, rules: [] } } } }
	let talkState = createEmptyState()
	const domain = createAiDomain({
		settings: { read: () => structuredClone(settings) },
		mutationAuthority: {
			patch: ({ ifVersion, patch }) => {
				assert.equal(ifVersion, settings.version)
				settings = { version: settings.version + 1, values: { ...settings.values, ...patch } }
			},
		},
		secrets: { get: () => "sk-test" },
		repository: { loadState: () => structuredClone(talkState), commitState: (next) => { talkState = structuredClone(next) } },
		getActivePetPack: async () => ({ manifest: { id: "cat", displayName: "Cat", actions: [] } }),
	})

	const router = createRouter({ basePath: "/api/v1" })
	router.use(middleware.requestId())
	router.use(middleware.errorBoundary())
	router.use(middleware.bearerAuth({ getSessionToken: () => "session" }))
	router.use(middleware.jsonBody())
	registerAiRuntimeRoutes(router, { getDomain: () => domain })

	const server = createServer((req, res) => void router.handle(req, res))
	await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve))
	t.after(async () => {
		await domain.dispose()
		server.closeAllConnections()
		await new Promise((resolve) => server.close(resolve))
	})

	const baseUrl = `http://127.0.0.1:${server.address().port}/api/v1`
	const createRes = await fetch(`${baseUrl}/ai/behavior/rules`, {
		method: "POST",
		headers: { authorization: "Bearer session", "content-type": "application/json" },
		body: JSON.stringify({
			id: "rule-1",
			enabled: true,
			priority: 10,
			when: { intent: "greet" },
			then: { type: "say", text: "hi" },
			arbitraryCreateKey: "dropped",
		}),
	})
	assert.equal(createRes.status, 200)

	const patchRes = await fetch(`${baseUrl}/ai/behavior/rules/rule-1`, {
		method: "PATCH",
		headers: { authorization: "Bearer session", "content-type": "application/json" },
		body: JSON.stringify({
			id: "hijacked-id",
			enabled: false,
			priority: 42,
			arbitraryPatchKey: "must-not-persist",
			extraNested: { evil: true },
		}),
	})
	assert.equal(patchRes.status, 200)

	const savedRule = settings.values.ai.behavior.rules[0]
	assert.equal(savedRule.id, "rule-1")
	assert.equal(savedRule.enabled, false)
	assert.equal(savedRule.priority, 42)
	assert.equal(savedRule.when.intent, "greet")
	assert.equal(Object.hasOwn(savedRule, "arbitraryCreateKey"), false)
	assert.equal(Object.hasOwn(savedRule, "arbitraryPatchKey"), false)
	assert.equal(Object.hasOwn(savedRule, "extraNested"), false)
})

test("Wave 5 Fix 6: ai-stream preserves typed ApiError codes and guards heartbeat writes", async (t) => {
	const [{ createRouter }, middleware, { registerAiRuntimeRoutes }, { streamAiChat }] = await Promise.all([
		import("../../services/backend/http/router.js"),
		import("../../services/backend/http/middleware.js"),
		import("../../services/backend/routes/ai-runtime.js"),
		import("../../services/backend/routes/ai-stream.js"),
	])

	let nextError = new middleware.ApiError("PROVIDER_TIMEOUT", "upstream timed out")
	const router = createRouter({ basePath: "/api/v1" })
	router.use(middleware.requestId())
	router.use(middleware.errorBoundary())
	router.use(middleware.bearerAuth({ getSessionToken: () => "session" }))
	router.use(middleware.jsonBody())
	registerAiRuntimeRoutes(router, {
		getDomain: () => ({
			chat: async () => { throw nextError },
		}),
	})

	const server = createServer((req, res) => void router.handle(req, res))
	await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve))
	t.after(() => {
		server.closeAllConnections()
		return new Promise((resolve) => server.close(resolve))
	})

	const baseUrl = `http://127.0.0.1:${server.address().port}/api/v1`
	for (const [error, expectedCode] of [
		[new middleware.ApiError("PROVIDER_TIMEOUT", "private timeout detail"), "PROVIDER_TIMEOUT"],
		[new middleware.ApiError("RATE_LIMITED", "rate limit detail"), "RATE_LIMITED"],
		[new middleware.ApiError("PROVIDER_ERROR", "upstream 502 detail"), "PROVIDER_ERROR"],
		[Object.assign(new Error("already active"), { code: "CONFLICT" }), "CONFLICT"],
		[new Error("secret stack detail"), "INTERNAL"],
		[Object.assign(new Error("socket reset"), { code: "ECONNRESET" }), "INTERNAL"],
	]) {
		nextError = error
		const response = await fetch(`${baseUrl}/ai/chat`, {
			method: "POST",
			headers: {
				authorization: "Bearer session",
				"content-type": "application/json",
				accept: "text/event-stream",
			},
			body: JSON.stringify({ message: "hello", requestId: `err-${expectedCode}` }),
		})
		assert.equal(response.status, 200)
		const terminal = parseSseEvents(await response.text()).at(-1)
		assert.equal(terminal.event, "ai.chat-done")
		assert.equal(terminal.data.ok, false)
		assert.equal(terminal.data.error.code, expectedCode)
		assert.equal(terminal.data.error.message, "AI request failed")
	}

	// Heartbeat write failure clears timer and does not throw
	const origSetInterval = globalThis.setInterval
	const origClearInterval = globalThis.clearInterval
	let heartbeatFn = null
	let clearedHandle = null
	const fakeTimer = { unref: () => {} }
	globalThis.setInterval = (fn) => { heartbeatFn = fn; return fakeTimer }
	globalThis.clearInterval = (handle) => { clearedHandle = handle }
	t.after(() => {
		globalThis.setInterval = origSetInterval
		globalThis.clearInterval = origClearInterval
	})

	const chatPending = Promise.withResolvers()
	const mockRes = {
		destroyed: false,
		writableEnded: false,
		writableLength: 0,
		once: () => {},
		removeListener: () => {},
		writeHead: () => {},
		write: (chunk) => {
			if (chunk === ": ping\n\n") throw new Error("broken pipe")
		},
		end: () => {},
	}
	const streamPromise = streamAiChat({
		req: { headers: { accept: "text/event-stream" } },
		res: mockRes,
		body: { message: "hello", requestId: "hb-test" },
	}, {
		ai: { chat: () => chatPending.promise },
	})

	assert.equal(typeof heartbeatFn, "function")
	assert.doesNotThrow(() => heartbeatFn())
	assert.equal(clearedHandle, fakeTimer)

	chatPending.resolve({ reply: "ok" })
	await streamPromise
})
