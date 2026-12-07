"use strict"

const assert = require("node:assert/strict")
const fs = require("node:fs")
const { createServer } = require("node:http")
const path = require("node:path")
const { describe, it } = require("node:test")

const repoRoot = path.resolve(__dirname, "../..")

const EXTRACTED_SHARED_UTILITIES = [
	"log-safety",
	"json-file-utils",
	"bounded-response-body",
	"creator-studio-repair-auth",
	"plugin-runtime-safety",
	"plugin-process-support",
	"plugin-network-client",
	"provider-response-limits",
	"provider-owner-policy",
	"provider-model-catalog",
]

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
		const backendDir = path.join(repoRoot, "services/backend")
		const backendFiles = collectCodeFiles(backendDir)
		assert.ok(backendFiles.length > 0, "expected JS/MJS/CJS files under services/backend/")

		for (const utility of EXTRACTED_SHARED_UTILITIES) {
			const sharedRuntimeFile = path.join(repoRoot, "packages/shared/runtime", `${utility}.cjs`)
			assert.equal(fs.existsSync(sharedRuntimeFile), true, `missing canonical shared runtime module: ${sharedRuntimeFile}`)
		}

		const utilityAlt = EXTRACTED_SHARED_UTILITIES.join("|")
		const forbiddenImportPattern = new RegExp(
			`apps[/\\\\]desktop[/\\\\]src[/\\\\]services[/\\\\](?:${utilityAlt})(?:\\.(?:js|mjs|cjs))?['"\`]`
		)

		const violations = []
		for (const filePath of backendFiles) {
			const source = fs.readFileSync(filePath, "utf8")
			const match = source.match(forbiddenImportPattern)
			if (match) {
				violations.push(`${path.relative(repoRoot, filePath)} -> ${match[0]}`)
			}
		}

		assert.deepEqual(
			violations,
			[],
			`services/backend/ must not import extracted shared utilities from apps/desktop/src/services/: ${violations.join("; ")}`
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
