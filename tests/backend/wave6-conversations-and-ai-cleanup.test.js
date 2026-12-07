"use strict"

const assert = require("node:assert/strict")
const fs = require("node:fs")
const Module = require("node:module")
const path = require("node:path")
const { test } = require("node:test")

const repoRoot = path.resolve(__dirname, "../..")

async function setupSqliteRepo(t) {
	const [
		{ openDatabase },
		{ migrate },
		{ createConversationsRepository },
	] = await Promise.all([
		import("../../services/backend/store/db.js"),
		import("../../services/backend/store/migrate.js"),
		import("../../services/backend/store/repositories/conversations.js"),
	])
	const db = await openDatabase({ file: ":memory:" })
	migrate({ db })
	t.after(() => db.close())

	const writes = []
	const trackedDb = {
		...db,
		prepare(sql) {
			const stmt = db.prepare(sql)
			return {
				...stmt,
				run(...params) {
					const result = stmt.run(...params)
					if (/^(INSERT|UPDATE|DELETE)\b/i.test(sql) && !sql.includes("ai_store_meta")) {
						writes.push({ sql, changes: Number(result.changes) })
					}
					return result
				},
			}
		},
	}

	return {
		db,
		writes,
		repository: createConversationsRepository({ db: trackedDb }),
	}
}

test("400-message conversation append + head trim with unique IDs executes 1 DELETE + 1 INSERT (0 UPDATEs)", async (t) => {
	const { writes, repository } = await setupSqliteRepo(t)
	const sessionId = "control-center:cat"
	const convKey = `${sessionId}:main`
	const makeMessage = (index) => ({
		id: `msg-${index}`,
		role: index % 2 === 0 ? "user" : "assistant",
		content: `message ${index}`,
		createdAt: new Date(Date.UTC(2026, 0, 1, 0, 0, index)).toISOString(),
	})

	const state = {
		schemaVersion: 1,
		sessions: { [sessionId]: { id: sessionId, petPackId: "cat", createdAt: "2026-01-01T00:00:00.000Z" } },
		conversations: { [convKey]: { id: "main", sessionId, petPackId: "cat", createdAt: "2026-01-01T00:00:00.000Z" } },
		messages: { [convKey]: Array.from({ length: 400 }, (_, i) => makeMessage(i)) },
		memories: {},
		personaOverrides: {},
		petUtterances: {},
		memoryJobs: {},
		traces: {},
	}

	repository.commitState(state)
	assert.equal(repository.commitChanges(state, { messages: [convKey] }).changes, 0)

	// Append msg-400 and head-trim msg-0 (keep last 400)
	state.messages[convKey] = [...state.messages[convKey].slice(1), makeMessage(400)]
	writes.length = 0
	const result = repository.commitChanges(state, { messages: [convKey] })

	assert.equal(result.changes, 2)
	const deletes = writes.filter((entry) => entry.sql.startsWith("DELETE FROM ai_messages"))
	const updates = writes.filter((entry) => entry.sql.startsWith("UPDATE ai_messages"))
	const inserts = writes.filter((entry) => entry.sql.startsWith("INSERT INTO ai_messages"))
	assert.equal(deletes.length, 1)
	assert.equal(updates.length, 0)
	assert.equal(inserts.length, 1)

	const loaded = repository.loadState()
	assert.equal(loaded.messages[convKey].length, 400)
	assert.deepEqual(loaded.messages[convKey], state.messages[convKey])
	assert.equal(loaded.messages[convKey][0].id, "msg-1")
	assert.equal(loaded.messages[convKey][399].id, "msg-400")
})

test("mid-list reorder and insertion with unique IDs preserve exact array order on loadState()", async (t) => {
	const { repository } = await setupSqliteRepo(t)
	const sessionId = "control-center:cat"
	const convKey = `${sessionId}:main`
	const msg = (id, content) => ({ id, role: "user", content, createdAt: "2026-01-01T00:00:00.000Z" })

	const state = {
		schemaVersion: 1,
		sessions: { [sessionId]: { id: sessionId, petPackId: "cat" } },
		conversations: { [convKey]: { id: "main", sessionId, petPackId: "cat" } },
		messages: { [convKey]: [msg("a", "alpha"), msg("b", "beta"), msg("c", "gamma")] },
		memories: {},
		personaOverrides: {},
		petUtterances: {},
		memoryJobs: {},
		traces: {},
	}
	repository.commitState(state)

	// Mid-list insertion
	state.messages[convKey] = [msg("a", "alpha"), msg("mid", "middle"), msg("b", "beta"), msg("c", "gamma")]
	repository.commitChanges(state, { messages: [convKey] })
	assert.deepEqual(repository.loadState().messages[convKey].map((m) => m.id), ["a", "mid", "b", "c"])

	// Reorder
	state.messages[convKey] = [msg("c", "gamma"), msg("a", "alpha"), msg("mid", "middle"), msg("b", "beta")]
	repository.commitChanges(state, { messages: [convKey] })
	assert.deepEqual(repository.loadState().messages[convKey].map((m) => m.id), ["c", "a", "mid", "b"])
})

test("ai_pet_utterances 100-item trim yields changes <= 2 and preserves exact order", async (t) => {
	const { writes, repository } = await setupSqliteRepo(t)
	const makeUtterance = (index) => ({
		id: `utt-${index}`,
		petPackId: "cat",
		text: `utterance ${index}`,
		source: "chat",
		ttlMs: 3000,
		createdAt: new Date(Date.UTC(2026, 0, 1, 0, 0, index)).toISOString(),
	})

	const state = {
		schemaVersion: 1,
		sessions: {},
		conversations: {},
		messages: {},
		memories: {},
		personaOverrides: {},
		petUtterances: { cat: Array.from({ length: 100 }, (_, i) => makeUtterance(i)) },
		memoryJobs: {},
		traces: {},
	}
	repository.commitState(state)

	state.petUtterances.cat = [...state.petUtterances.cat.slice(1), makeUtterance(100)]
	writes.length = 0
	const result = repository.commitChanges(state, { petUtterances: ["cat"] })

	assert.equal(result.changes, 2)
	assert.equal(writes.filter((entry) => entry.sql.startsWith("UPDATE ai_pet_utterances")).length, 0)
	const loaded = repository.loadState()
	assert.equal(loaded.petUtterances.cat.length, 100)
	assert.deepEqual(loaded.petUtterances.cat, state.petUtterances.cat)
})

test("services/backend/routes/ai.js prunes registerAiTalkRoutes and AI_TALK_ROUTES while keeping active exports", async () => {
	const aiRoutes = await import("../../services/backend/routes/ai.js")
	assert.equal("registerAiTalkRoutes" in aiRoutes, false)
	assert.equal("AI_TALK_ROUTES" in aiRoutes, false)
	assert.equal(typeof aiRoutes.registerAiRoutes, "function")
	assert.equal(typeof aiRoutes.registerAiSecretRoutes, "function")
	assert.equal(Array.isArray(aiRoutes.AI_ROUTES), true)
	assert.equal(Array.isArray(aiRoutes.AI_SECRET_ROUTES), true)
	assert.equal(typeof aiRoutes.validateHatchRunId, "function")
	assert.equal(typeof aiRoutes.validateHatchConfig, "function")
	assert.equal(typeof aiRoutes.validateHatchStart, "function")
})

test("dead build/notarize.js and its .gitignore negation are removed", () => {
	assert.equal(fs.existsSync(path.join(repoRoot, "build/notarize.js")), false)
	const gitignore = fs.readFileSync(path.join(repoRoot, ".gitignore"), "utf8")
	assert.equal(gitignore.includes("!build/notarize.js"), false)
})

test("handleAiTalkRequest fails safely with BACKEND_UNAVAILABLE when optional service methods are missing", async () => {
	const ipcPath = require.resolve("../../apps/desktop/src/ipc")
	delete require.cache[ipcPath]
	const originalLoad = Module._load
	const ipcMain = { handlers: new Map(), listeners: new Map(), handle(ch, fn) { this.handlers.set(ch, fn) }, on(ch, fn) { this.listeners.set(ch, fn) } }
	Module._load = function patchedLoad(request, parent, isMain) {
		if (request === "electron") {
			return {
				ipcMain,
				BrowserWindow: { fromWebContents: () => null },
				app: { quit: () => {} },
				dialog: {},
				screen: { getDisplayMatching: () => ({ workArea: { x: 0, y: 0, width: 900, height: 700 } }) },
			}
		}
		return originalLoad.call(this, request, parent, isMain)
	}
	let registerIpcHandlers
	try {
		({ registerIpcHandlers } = require(ipcPath))
	} finally {
		Module._load = originalLoad
	}

	const runtime = registerIpcHandlers({
		ipcMainService: ipcMain,
		getPetWindow: () => null,
		petService: {
			onSay: () => {},
			onAction: () => {},
			onEvent: () => {},
			getAnimations: () => ({ actions: [] }),
			getPreviewAnimations: () => ({ actions: [] }),
			reloadAnimations: () => ({ actions: [] }),
			getSettings: () => ({ localHttp: {}, menuPosition: "auto" }),
			saveSettings: (s) => s,
			say: (p) => p,
			playAction: (p) => p,
			setEvent: (p) => p,
		},
		petPackService: {},
		aiService: {},
		aiTalkService: {},
		hatchPetAgentService: {},
		imageGenerationModelService: {},
		behaviorOrchestratorService: {},
		localHttpService: { getStatus: () => ({ enabled: false, host: "127.0.0.1", port: 0, mcp: { activeSessions: 0, sessionTtlMs: 0 } }) },
		createSettingsWindow: () => {},
		appLogService: { record: () => {} },
	})

	const operations = [
		{ operation: "config.get" },
		{ operation: "persona.get" },
		{ operation: "memory.list" },
		{ operation: "conversation.list" },
		{ operation: "behavior.get" },
		{ operation: "behavior.diagnostics.export" },
		{ operation: "trace.get", payload: { conversationId: "c1" } },
		{ operation: "trace.export", payload: { filters: {} } },
		{ operation: "hatch.agents" },
		{ operation: "hatch.config.get" },
		{ operation: "hatch.run.status", payload: { runId: "r1" } },
		{ operation: "image.health" },
		{ operation: "image.models" },
	]

	for (const req of operations) {
		await assert.rejects(
			() => runtime.handleAiTalkRequest(req),
			(error) => error && error.code === "BACKEND_UNAVAILABLE" && !(error instanceof TypeError),
			`Expected BACKEND_UNAVAILABLE for ${req.operation}`
		)
	}

	assert.deepEqual(await runtime.handleAiTalkRequest({ operation: "hatch.stop", payload: { runId: "r1" } }), { canceled: false })
	assert.deepEqual(await runtime.handleAiTalkRequest({ operation: "hatch.budget", payload: { runId: "r1" } }), { runId: "r1", budget: null })
})
