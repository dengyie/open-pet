"use strict"

const assert = require("node:assert/strict")
const fs = require("node:fs")
const { createServer } = require("node:http")
const path = require("node:path")
const { describe, it } = require("node:test")

const repoRoot = path.resolve(__dirname, "../..")

const CANONICAL_SHARED_RUNTIME_MODULES = [
	// Wave 6-1 (10 modules)
	"log-safety.cjs",
	"json-file-utils.cjs",
	"bounded-response-body.cjs",
	"creator-studio-repair-auth.cjs",
	"plugin-runtime-safety.cjs",
	"plugin-process-support.cjs",
	"plugin-network-client.cjs",
	"provider-response-limits.cjs",
	"provider-owner-policy.cjs",
	"provider-model-catalog.cjs",
	// Wave 7-1 (18 modules)
	"plugin-manifest.cjs",
	"plugin-config-schema.cjs",
	"service-process-tree.cjs",
	"zip-archive-utils.cjs",
	"plugin-github-import-service.cjs",
	"plugin-install-service.cjs",
	"bundled-plugin-sync-service.cjs",
	"hatch-pet-agent-contracts.cjs",
	"pet-utterance-log-service.cjs",
	"ai-action-orchestrator.cjs",
	"behavior-orchestrator-service.cjs",
	"plugin-service-state.cjs",
	"control-center-adapters.cjs",
	"pet-pack-schema.cjs",
	"pet-pack-codex.cjs",
	"pet-pack-loader.cjs",
	"sharp-compat.cjs",
	"image-generation-model-service.cjs",
]

const ALLOWED_CREATOR_STUDIO_BACKEND_BRIDGES = [
	"services/backend/domains/ai/image-generation.js -> apps/desktop/src/services/video-generation-model-service.js",
	"services/backend/domains/creator/index.js -> apps/desktop/src/services/creator-workflow-service.js",
	"services/backend/index.js -> apps/desktop/src/services/hatch-pet-agent-service.js",
	"services/backend/index.js -> examples/plugins/creator-studio/lib/video-provider-capabilities.js",
].sort()

function collectCodeFiles(dirPath) {
	const files = []
	for (const entry of fs.readdirSync(dirPath, { withFileTypes: true })) {
		if (entry.name === "node_modules") continue
		const fullPath = path.join(dirPath, entry.name)
		if (entry.isDirectory()) {
			files.push(...collectCodeFiles(fullPath))
		} else if (entry.isFile() && /\.(?:js|mjs|cjs)$/.test(entry.name)) {
			files.push(fullPath)
		}
	}
	return files
}

function findBackendExternalBridgeImports(backendFiles) {
	const matchedPairs = new Set()
	const staticSpecifierPatterns = [
		/\brequire(?:\.resolve)?\s*\(\s*(['"`])([^'"`]+)\1\s*\)/g,
		/\bcreateRequire\s*\([^)]*\)\s*\(\s*(['"`])([^'"`]+)\1\s*\)/g,
		/(?:^|[;\n])\s*(?:import|export)\s+(?:type\s+)?(?:[\w*{}\s,$]+?\s+from\s+)(['"`])([^'"`]+)\1/g,
		/(?:^|[;\n])\s*import\s+(['"`])([^'"`]+)\1/g,
		/\bimport\s*\(\s*(['"`])([^'"`]+)\1\s*\)/g,
	]
	const dynamicExternalCallPattern = /\b(?:require(?:\.resolve)?|import)\s*\(([^)]*?(?:apps[/\\]desktop[/\\]|examples[/\\]plugins[/\\])[^)]*)\)/g

	for (const filePath of backendFiles) {
		const backendRel = path.relative(repoRoot, filePath).replace(/\\/g, "/")
		const source = fs.readFileSync(filePath, "utf8")

		for (const pattern of staticSpecifierPatterns) {
			pattern.lastIndex = 0
			let match
			while ((match = pattern.exec(source)) !== null) {
				const normalizedSpec = match[2].replace(/\\/g, "/")
				if (normalizedSpec.startsWith(".")) {
					const resolvedAbs = path.resolve(path.dirname(filePath), normalizedSpec)
					const resolvedRel = path.relative(repoRoot, resolvedAbs).replace(/\\/g, "/")
					if (resolvedRel.startsWith("apps/desktop/") || resolvedRel.startsWith("examples/plugins/")) {
						matchedPairs.add(`${backendRel} -> ${resolvedRel}`)
					}
				} else if (normalizedSpec.includes("apps/desktop/") || normalizedSpec.includes("examples/plugins/")) {
					matchedPairs.add(`${backendRel} -> ${normalizedSpec}`)
				}
			}
		}

		dynamicExternalCallPattern.lastIndex = 0
		let dynamicMatch
		while ((dynamicMatch = dynamicExternalCallPattern.exec(source)) !== null) {
			const argText = dynamicMatch[1].trim()
			if (/^(['"`])([^'"`]+)\1$/.test(argText)) continue
			matchedPairs.add(`${backendRel} -> dynamic(${argText.replace(/\s+/g, " ")})`)
		}
	}

	return [...matchedPairs].sort()
}

function parseSseFrames(buffer) {
	const frames = []
	const normalized = buffer.replace(/\r\n/g, "\n")
	const parts = normalized.split("\n\n")
	const remainder = parts.pop() ?? ""
	for (const block of parts) {
		if (!block.trim()) continue
		const lines = block.split("\n").filter((line) => !line.startsWith(":"))
		if (lines.length === 0) continue
		let id = null
		let event = null
		const dataLines = []
		for (const line of lines) {
			if (line.startsWith("id:")) {
				const rawId = line.slice(3).trim()
				id = /^\d+$/.test(rawId) ? Number(rawId) : rawId
			} else if (line.startsWith("event:")) {
				event = line.slice(6).trim()
			} else if (line.startsWith("data:")) {
				dataLines.push(line.slice(5).trimStart())
			}
		}
		if (event !== null || dataLines.length > 0) {
			const rawData = dataLines.join("\n")
			frames.push({
				id,
				event,
				data: rawData ? JSON.parse(rawData) : null,
			})
		}
	}
	return { frames, remainder }
}

async function readSseFramesUntil(response, predicate) {
	const reader = response.body.getReader()
	const decoder = new TextDecoder()
	let buffer = ""
	const frames = []
	try {
		while (!predicate(frames)) {
			const { value, done } = await reader.read()
			if (done) break
			buffer += decoder.decode(value, { stream: true })
			const parsed = parseSseFrames(buffer)
			buffer = parsed.remainder
			frames.push(...parsed.frames)
		}
		return frames
	} finally {
		await reader.cancel().catch(() => {})
	}
}

async function withIsolatedSseServer(run, { heartbeatMs = 60_000 } = {}) {
	const [
		{ createEventHub, MAX_REPLAY_EVENTS },
		{ registerEventRoutes },
		{ createRouter },
		middleware,
	] = await Promise.all([
		import("../../services/backend/events/hub.js"),
		import("../../services/backend/routes/events.js"),
		import("../../services/backend/http/router.js"),
		import("../../services/backend/http/middleware.js"),
	])

	const hub = createEventHub({ heartbeatMs })
	const router = createRouter({ basePath: "/api/v1" })
	router.use(middleware.requestId())
	router.use(middleware.errorBoundary())
	registerEventRoutes({ router, hub })

	const server = createServer((req, res) => void router.handle(req, res))
	await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve))
	try {
		const baseUrl = `http://127.0.0.1:${server.address().port}/api/v1`
		return await run({ hub, baseUrl, MAX_REPLAY_EVENTS })
	} finally {
		hub.closeAll()
		server.closeAllConnections?.()
		await new Promise((resolve) => server.close(resolve))
	}
}

describe("Contract & Architecture Boundary Parity", () => {
	it("enforces SSE events & topic parity, topic query filtering, and bounded replay on reconnect", async () => {
		const contracts = await import("@openpet/contracts")
		const {
			EVENT_NAMES,
			SSE_TOPICS,
			EVENT_TOPIC,
			ALWAYS_DELIVERED_TOPICS,
			DEFAULT_SUBSCRIBED_TOPICS,
		} = contracts

		assert.ok(Array.isArray(EVENT_NAMES) && EVENT_NAMES.length > 0)
		assert.ok(Array.isArray(SSE_TOPICS) && SSE_TOPICS.length > 0)
		assert.equal(typeof EVENT_TOPIC, "object")
		assert.deepEqual([...ALWAYS_DELIVERED_TOPICS], ["system"])
		for (const topic of DEFAULT_SUBSCRIBED_TOPICS) {
			assert.ok(SSE_TOPICS.includes(topic), `default topic ${topic} must be in SSE_TOPICS`)
		}
		assert.deepEqual(Object.keys(EVENT_TOPIC).sort(), [...EVENT_NAMES].sort())
		for (const name of EVENT_NAMES) {
			assert.ok(
				SSE_TOPICS.includes(EVENT_TOPIC[name]),
				`EVENT_TOPIC[${name}] = ${EVENT_TOPIC[name]} must be a valid SSE topic`
			)
		}

		// 1a. Burst > MAX_REPLAY_EVENTS (200) + reconnect with old Last-Event-ID
		await withIsolatedSseServer(async ({ hub, baseUrl, MAX_REPLAY_EVENTS }) => {
			assert.equal(MAX_REPLAY_EVENTS, 200)

			const burstCount = MAX_REPLAY_EVENTS + 60
			for (let seq = 1; seq <= burstCount; seq += 1) {
				const eventName = seq % 3 === 0 ? "settings.changed" : "job.created"
				hub.publish(eventName, { seq })
			}
			// Final system event inside the retained tail to act as an unambiguous stream marker
			const markerId = hub.publish("backend.degraded", { reason: "replay-boundary-check" })
			assert.equal(markerId, burstCount + 1)

			const ac = new AbortController()
			try {
				const res = await fetch(`${baseUrl}/events?topics=jobs`, {
					headers: { "last-event-id": "1" },
					signal: ac.signal,
				})
				assert.equal(res.status, 200)

				const frames = await readSseFramesUntil(
					res,
					(items) => items.some((frame) => frame.id === markerId)
				)

				const minRetainedId = markerId - MAX_REPLAY_EVENTS + 1
				assert.ok(frames.length <= MAX_REPLAY_EVENTS, `replayed ${frames.length} frames, expected <= ${MAX_REPLAY_EVENTS}`)
				assert.ok(frames.every((frame) => frame.id >= minRetainedId), "no stale pre-window events may replay")
				assert.ok(!frames.some((frame) => frame.id <= minRetainedId - 1), "evicted events must not replay")
				for (const frame of frames) {
					const topic = EVENT_TOPIC[frame.event]
					assert.ok(
						topic === "jobs" || ALWAYS_DELIVERED_TOPICS.includes(topic),
						`unexpected replayed event ${frame.event} (topic=${topic}) for ?topics=jobs`
					)
				}
				const expectedJobsCount = Array.from(
					{ length: burstCount - minRetainedId + 1 },
					(_, offset) => minRetainedId + offset
				).filter((seq) => seq % 3 !== 0).length
				assert.equal(
					frames.filter((frame) => frame.event === "job.created").length,
					expectedJobsCount
				)
			} finally {
				ac.abort()
			}
		})

		// 1b. Topic query filtering across every canonical event in EVENT_NAMES
		await withIsolatedSseServer(async ({ hub, baseUrl }) => {
			const badRes = await fetch(`${baseUrl}/events?topics=nonexistent-topic`)
			assert.equal(badRes.status, 400)
			const badJson = await badRes.json()
			assert.equal(badJson.ok, false)
			assert.equal(badJson.error.code, "VALIDATION_FAILED")

			const requested = ["jobs", "settings"]
			const allowedTopics = new Set([...requested, ...ALWAYS_DELIVERED_TOPICS])

			// Publish an initial system event so Last-Event-ID replay immediately flushes HTTP 200 headers
			const primeId = hub.publish("backend.degraded", { reason: "stream-open" })

			const ac = new AbortController()
			try {
				const res = await fetch(`${baseUrl}/events?topics=${requested.join(",")}`, {
					headers: { "last-event-id": "0" },
					signal: ac.signal,
				})
				assert.equal(res.status, 200)

				const nonSystemEvents = EVENT_NAMES.filter((name) => !ALWAYS_DELIVERED_TOPICS.includes(EVENT_TOPIC[name]))
				const systemEvents = EVENT_NAMES.filter((name) => ALWAYS_DELIVERED_TOPICS.includes(EVENT_TOPIC[name]))
				const publishOrder = [...nonSystemEvents, ...systemEvents]

				let lastId = primeId
				for (const name of publishOrder) {
					lastId = hub.publish(name, { event: name })
				}

				const frames = await readSseFramesUntil(
					res,
					(items) => items.some((frame) => frame.id === lastId)
				)

				const liveFrames = frames.filter((frame) => frame.id > primeId)
				const expectedEvents = publishOrder.filter((name) => allowedTopics.has(EVENT_TOPIC[name]))
				assert.deepEqual(
					liveFrames.map((frame) => frame.event),
					expectedEvents
				)
				for (const frame of liveFrames) {
					assert.ok(
						allowedTopics.has(EVENT_TOPIC[frame.event]),
						`received ${frame.event} whose topic ${EVENT_TOPIC[frame.event]} is not in ${[...allowedTopics].join(",")}`
					)
				}
			} finally {
				ac.abort()
			}
		})
	})

	it("guards against dead AI talk route re-export while keeping active AI exports and route registry parity", async () => {
		const [aiRoutes, registry] = await Promise.all([
			import("../../services/backend/routes/ai.js"),
			import("../../services/backend/routes/registry.js"),
		])

		assert.equal(aiRoutes.registerAiTalkRoutes, undefined)
		assert.equal(aiRoutes.AI_TALK_ROUTES, undefined)
		assert.equal(Object.hasOwn(aiRoutes, "registerAiTalkRoutes"), false)
		assert.equal(Object.hasOwn(aiRoutes, "AI_TALK_ROUTES"), false)

		assert.equal(typeof aiRoutes.registerAiRoutes, "function")
		assert.equal(typeof aiRoutes.registerAiSecretRoutes, "function")
		assert.equal(Array.isArray(aiRoutes.AI_ROUTES), true)
		assert.ok(aiRoutes.AI_ROUTES.length > 0)
		assert.equal(Array.isArray(aiRoutes.AI_SECRET_ROUTES), true)
		assert.ok(aiRoutes.AI_SECRET_ROUTES.length > 0)

		const actualRoutes = registry.registeredImplementedRoutes()
		assert.equal(new Set(registry.IMPLEMENTED_API_ROUTES).size, registry.IMPLEMENTED_API_ROUTES.length)
		assert.deepEqual([...registry.IMPLEMENTED_API_ROUTES].sort(), [...actualRoutes].sort())
		for (const route of [...aiRoutes.AI_ROUTES, ...aiRoutes.AI_SECRET_ROUTES]) {
			assert.ok(actualRoutes.includes(route), `active AI route ${route} missing from registeredImplementedRoutes()`)
		}
	})

	it("enforces architecture & shared runtime boundary under services/backend/", () => {
		const runtimeDir = path.join(repoRoot, "packages/shared/runtime")
		const actualCjsFiles = fs.readdirSync(runtimeDir, { withFileTypes: true })
			.filter((entry) => entry.isFile() && entry.name.endsWith(".cjs"))
			.map((entry) => entry.name)
			.sort()
		assert.equal(CANONICAL_SHARED_RUNTIME_MODULES.length, 28)
		assert.equal(new Set(CANONICAL_SHARED_RUNTIME_MODULES).size, 28)
		assert.deepEqual(
			actualCjsFiles,
			[...CANONICAL_SHARED_RUNTIME_MODULES].sort(),
			"packages/shared/runtime/*.cjs files drifted from the 28-module canonical registry"
		)
		for (const fileName of CANONICAL_SHARED_RUNTIME_MODULES) {
			const sharedRuntimeFile = path.join(runtimeDir, fileName)
			assert.equal(fs.existsSync(sharedRuntimeFile), true, `missing canonical shared runtime module: ${sharedRuntimeFile}`)
		}

		const backendDir = path.join(repoRoot, "services/backend")
		const backendFiles = collectCodeFiles(backendDir)
		assert.ok(backendFiles.length > 0, "expected JS/MJS/CJS files under services/backend/")

		const matchedPairs = findBackendExternalBridgeImports(backendFiles)
		assert.deepEqual(
			matchedPairs,
			ALLOWED_CREATOR_STUDIO_BACKEND_BRIDGES,
			`services/backend/ external desktop/plugin bridge imports must match the exact 4-import Creator-Studio allowlist. Found: ${matchedPairs.join("; ")}`
		)
	})

	it("preserves packaging exclusions and unpacked runtime invariants in package.json", () => {
		const pkg = JSON.parse(fs.readFileSync(path.join(repoRoot, "package.json"), "utf8"))
		const buildFiles = pkg.build?.files
		const asarUnpack = pkg.build?.asarUnpack

		assert.ok(Array.isArray(buildFiles), "package.json build.files must be an array")
		assert.ok(Array.isArray(asarUnpack), "package.json build.asarUnpack must be an array")

		const requiredExclusions = [
			"!apps/control-center/**",
			"!apps/web-control/**",
			"!packages/*/src/**",
		]
		for (const pattern of requiredExclusions) {
			assert.ok(
				buildFiles.includes(pattern),
				`package.json build.files missing source-only exclusion: ${pattern}`
			)
		}

		const requiredUnpacked = [
			"services/backend/**",
			"packages/contracts/**",
			"packages/shared/runtime/**",
			"node_modules/@openpet/shared/**",
		]
		for (const pattern of requiredUnpacked) {
			assert.ok(
				asarUnpack.includes(pattern),
				`package.json build.asarUnpack missing unpacked runtime requirement: ${pattern}`
			)
		}
	})
})
