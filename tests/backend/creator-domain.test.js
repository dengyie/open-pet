"use strict"

const assert = require("node:assert/strict")
const fs = require("node:fs")
const http = require("node:http")
const os = require("node:os")
const path = require("node:path")
const { test } = require("node:test")
const sharp = require("sharp")
const { createMessageHandler } = require("../../apps/desktop/src/sidecar/message-handler")
const { createPluginService } = require("../../apps/desktop/src/services/plugin-service")

async function fixture() {
	const [{ openDatabase }, { migrate }, { createCreatorDomain }] = await Promise.all([
		import("../../services/backend/store/db.js"),
		import("../../services/backend/store/migrate.js"),
		import("../../services/backend/domains/creator/index.js"),
	])
	const db = await openDatabase({ file: ":memory:" })
	migrate({ db })
	const requests = []
	const queued = []
	const shell = {
		request: async (request) => {
			requests.push(request)
			return {
				body: {
					type: "creator.result",
					operation: request.operation,
					ok: true,
					result: request.operation === "bind-reference"
						? { reference: { fileName: "front.png", relativePath: "runs/run-1/inputs/front.png", contentHash: "a".repeat(64), width: 128, height: 128 } }
						: { run: { runId: "run-1", mode: "single-action", status: "completed", sourcePath: "/private/secret.png" } },
			},
			}
		},
	}
	const creator = createCreatorDomain({ db, shell, enqueueJob: (input) => { queued.push(input); return { id: input.id } } })
	return { db, creator, requests, queued }
}

test("Creator domain persists flow/reference metadata without absolute paths or tokens", async (t) => {
	const ctx = await fixture()
	t.after(() => ctx.db.close())
	const flow = ctx.creator.createFlow({ name: "default", config: { apiKey: "sk-secret", prompt: "front" } })
	assert.equal(flow.config.apiKey, "[redacted]")
	assert.equal(ctx.creator.listFlows()[0].config.apiKey, "[redacted]")
	const bound = await ctx.creator.bindReference({ targetType: "editable-action-host", targetId: "legacy-editable-host", referenceToken: "opaque-token" })
	assert.equal(bound.reference.relativePath, "runs/run-1/inputs/front.png")
	assert.equal(ctx.requests[0].payload.referenceToken, "opaque-token")
	const persisted = ctx.db.prepare("SELECT token_hash, relative_path, metadata_json FROM creator_references").get()
	assert.equal(persisted.token_hash, require("node:crypto").createHash("sha256").update("opaque-token").digest("hex"))
	assert.equal(persisted.relative_path.includes("/"), true)
	assert.equal(persisted.metadata_json.includes("/private"), false)
})

test("Creator jobs keep secret input in memory and persist only redacted payload", async (t) => {
	const ctx = await fixture()
	t.after(() => ctx.db.close())
	const queued = ctx.creator.enqueueCharacter({ characterName: "Cat", stylePrompt: "clean", referenceImageToken: "opaque-token" })
	assert.equal(queued.jobId, ctx.queued[0].id)
	assert.deepEqual(ctx.queued[0].input, {
		operation: "creator.character",
		flowId: "",
		characterName: "Cat",
		stylePrompt: "clean",
	})
	assert.equal(ctx.creator.getJobInput(queued.jobId).referenceImageToken, "opaque-token")
})

test("Creator result serialization strips absolute paths from public run state", async (t) => {
	const ctx = await fixture()
	t.after(() => ctx.db.close())
	const state = await ctx.creator.getState()
	assert.equal(JSON.stringify(state).includes("/private/secret.png"), false)
})

test("Creator Shell generation uses the plugin execution deadline instead of the dialog deadline", async (t) => {
	const ctx = await fixture()
	t.after(() => ctx.db.close())
	const { createCreatorDomain } = await import("../../services/backend/domains/creator/index.js")
	const calls = []
	const creator = createCreatorDomain({ db: ctx.db, shell: {
		request: async (request, options) => {
			calls.push({ request, options })
			return { body: { type: "creator.result", operation: request.operation, ok: true, result: {} } }
		},
	} })
	await creator.runWorkflow({ operation: "retry-action", runId: "whale-maid", actionId: "idle" })
	await creator.getState()
	assert.equal(calls[0].options.timeoutMs, 43_560_000)
	assert.equal(calls[1].options.timeoutMs, undefined, "read operations retain the short default")
})

test("Creator reference upload forwards the complete validated image instead of truncating it as display text", async (t) => {
	const ctx = await fixture()
	t.after(() => ctx.db.close())
	const bytes = await require("sharp")({ create: { width: 128, height: 128, channels: 4, background: "#ff6699" } })
		.png({ compressionLevel: 0 }).toBuffer()
	const encoded = bytes.toString("base64")
	assert.ok(encoded.length > 8_000)
	await ctx.creator.uploadReference({ targetType: "pet-pack", targetId: "whale-maid", fileName: "reference.png", mimeType: "image/png", dataBase64: encoded })
	assert.equal(ctx.requests.at(-1).operation, "upload-reference")
	assert.equal(ctx.requests.at(-1).payload.dataBase64.length, encoded.length)
	assert.deepEqual(Buffer.from(ctx.requests.at(-1).payload.dataBase64, "base64"), bytes)
})

test("Backend Creator reads terminal state from the validated plugin run file", async (t) => {
	const ctx = await fixture()
	t.after(() => ctx.db.close())
	const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), "openpet-creator-run-state-sync-"))
	t.after(() => fs.rmSync(dataDir, { recursive: true, force: true }))
	const runId = "run-disk-failed"
	const runDir = path.join(dataDir, "runs", runId)
	fs.mkdirSync(runDir, { recursive: true })
	fs.writeFileSync(path.join(runDir, "run.json"), JSON.stringify({
		runId,
		status: "failed",
		currentStep: "final-package",
		reviewStatus: "pending",
		importStatus: "not-imported",
		error: "visual-defect-board-unreadable",
		backendStatus: { state: "failed", message: "visual-defect-board-unreadable" },
	}))
	ctx.db.prepare("INSERT INTO creator_runs (id, owner, flow_id, mode, status, state_json, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)")
		.run(runId, "desktop", null, "full-pet", "awaiting_identity_review", JSON.stringify({ runId, creatorExecution: "backend" }), 1, 2)
	const creator = (await import("../../services/backend/domains/creator/index.js")).createCreatorDomain({
		db: ctx.db,
		creatorDataDir: () => dataDir,
		runPluginCommand: async () => { throw new Error("not expected") },
	})
	const state = await creator.getState()
	assert.equal(state.backendLastRun.status, "failed")
	assert.equal(state.backendLastRun.state.currentStep, "final-package")
	assert.equal(state.backendLastRun.state.error, "visual-defect-board-unreadable")
	assert.equal(state.backendLastRun.diagnostics.runStatus, "failed")
	const last = await creator.getLastRun()
	assert.equal(last.run.status, "failed")
})

for (const desktopWins of [true, false]) {
	test(`Creator endpoints select the newer ${desktopWins ? "desktop" : "Web"} run without rewriting recency`, async (t) => {
		const { db } = await fixture()
		t.after(() => db.close())
		const { createCreatorDomain } = await import("../../services/backend/domains/creator/index.js")
		const desktopRun = {
			runId: "desktop-preview", state: "preview-ready", mode: "single-action",
			updatedAt: desktopWins ? "2026-06-01T00:00:02Z" : undefined,
			createdAt: "2026-06-01T00:00:00Z",
			diagnostics: { runStatus: "ready_for_review" },
		}
		const webRunId = "web-failed"
		const webUpdatedAt = Date.parse("2026-06-01T00:00:01Z")
		db.prepare("INSERT INTO creator_runs (id, owner, mode, status, state_json, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?)")
			.run(webRunId, "desktop", "full-pet", "failed", JSON.stringify({ runId: webRunId, creatorExecution: "backend", error: "old failure" }), webUpdatedAt - 1, webUpdatedAt)
		const creator = createCreatorDomain({
			db,
			shell: { request: async ({ operation }) => ({
				body: {
					type: "creator.result", operation, ok: true,
					result: operation === "get-state" ? { lastRun: desktopRun, provider: { ready: true } } : { run: desktopRun },
				},
			}) },
		})
		const state = await creator.getState()
		const last = await creator.getLastRun()
		assert.equal(state.provider.ready, true)
		assert.equal(state.backendLastRun.state.runId, webRunId)
		assert.equal(last.backendLastRun.status, "failed")
		for (const [response, run] of [[state, state.lastRun], [last, last.run]]) {
			assert.equal(run.runId || run.state.runId, desktopWins ? desktopRun.runId : webRunId)
			assert.equal(desktopWins ? run.state : run.status, desktopWins ? "preview-ready" : "failed")
			assert.deepEqual(response.diagnostics, desktopWins ? desktopRun.diagnostics : null)
		}
		if (!desktopWins) assert.equal(state.desktopLastRun.runId, desktopRun.runId)
		assert.equal(db.prepare("SELECT COUNT(*) AS count FROM creator_runs").get().count, 1)
	})
}

test("Creator endpoints use Studio approval recency even when the Web run's index is older", async (t) => {
	const { db } = await fixture()
	t.after(() => db.close())
	const { createCreatorDomain } = await import("../../services/backend/domains/creator/index.js")
	const { createRun, updateRunStatus } = require("../../examples/plugins/creator-studio/lib/run-store")
	const { createCreatorStudioServer } = require("../../examples/plugins/creator-studio/service/studio-service")
	const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), "openpet-creator-approval-recency-"))
	t.after(() => fs.rmSync(dataDir, { recursive: true, force: true }))
	const start = Date.now() - 60_000
	const { runId } = createRun({
		dataDir, input: { petName: "Review Cat", creatorExecution: "backend" },
		now: () => new Date(start).toISOString(),
	})
	updateRunStatus({ dataDir, runId, status: "ready_for_review", now: () => new Date(start + 1_000).toISOString() })
	const desktopRun = { runId: "desktop-preview", state: "preview-ready", updatedAt: start + 3_000 }
	const insert = db.prepare("INSERT INTO creator_runs (id, owner, mode, status, state_json, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?)")
	insert.run(runId, "desktop", "full-pet", "ready_for_review", JSON.stringify({ runId, creatorExecution: "backend" }), start, start + 1_000)
	insert.run("other-web", "desktop", "full-pet", "failed", JSON.stringify({ runId: "other-web", creatorExecution: "backend" }), start, start + 2_000)
	insert.run(desktopRun.runId, "desktop", "full-pet", "preview-ready", JSON.stringify(desktopRun), start, desktopRun.updatedAt)
	const shell = { request: async ({ operation }) => ({
		body: {
			type: "creator.result", operation, ok: true,
			result: operation === "get-state" ? { lastRun: desktopRun } : { run: desktopRun },
		},
	}) }
	const creatorDataDir = () => dataDir
	const creator = createCreatorDomain({ db, shell, creatorDataDir })
	const offlineCreator = createCreatorDomain({ db, creatorDataDir, runPluginCommand: async () => assert.fail("Unexpected command") })
	assert.equal((await creator.getState()).lastRun.runId, desktopRun.runId)
	assert.equal((await creator.getLastRun()).run.runId, desktopRun.runId)
	assert.equal((await offlineCreator.getState()).lastRun.id, desktopRun.runId)

	const server = createCreatorStudioServer({ dataDir })
	await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve))
	t.after(() => new Promise((resolve) => server.close(resolve)))
	const approval = await fetch(`http://127.0.0.1:${server.address().port}/api/runs/${runId}/approve`, {
		method: "POST",
		headers: { "Content-Type": "application/json" },
		body: JSON.stringify({ humanApproval: { approved: true, source: "creator-studio-dashboard", approvedAt: new Date().toISOString(), evidenceVersion: 1 } }),
	})
	const approved = await approval.json()
	assert.equal(approval.status, 200, approved.error)
	assert.equal(approved.run.status, "approved")
	const updatedAt = Date.parse(approved.run.updatedAt)
	assert.ok(updatedAt > desktopRun.updatedAt)
	assert.equal(db.prepare("SELECT updated_at FROM creator_runs WHERE id = ?").get(runId).updated_at, start + 1_000)
	for (const domain of [creator, offlineCreator]) {
		const state = await domain.getState()
		const last = await domain.getLastRun()
		assert.equal(state.backendLastRun.id, runId)
		for (const run of [state.lastRun, last.run]) {
			assert.equal(run.id, runId)
			assert.equal(run.status, "approved")
			assert.equal(run.updatedAt, updatedAt)
		}
	}
})

test("Creator reference deletion is delegated to Shell before metadata removal", async (t) => {
	const ctx = await fixture()
	t.after(() => ctx.db.close())
	ctx.db.prepare("INSERT INTO creator_references (id, owner, target_type, target_id, token_hash, file_name, width, height, content_hash, relative_path, metadata_json, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)")
		.run("ref-1", "desktop", "editable-action-host", "legacy-editable-host", "hash", "front.png", 1, 1, "", "runs/front.png", "{}", 1, 1)
	const result = await ctx.creator.deleteReference({ targetType: "editable-action-host", targetId: "legacy-editable-host" })
	assert.deepEqual(result, { deleted: true, targetType: "editable-action-host", targetId: "legacy-editable-host" })
	assert.equal(ctx.requests.at(-1).operation, "delete-reference")
	assert.equal(ctx.db.prepare("SELECT COUNT(*) AS count FROM creator_references").get().count, 0)
})

test("Creator backend image mode owns generation and persists a reviewable image artifact", async (t) => {
	const ctx = await fixture()
	t.after(() => ctx.db.close())
	const calls = []
	const ai = {
		createWebImageInput: (input, jobId) => {
			calls.push(["input", input, jobId])
			return { ...input, output: { dataDir: "/data", dataRelativeDir: `creator-web/runs/${jobId}` } }
		},
		prepareGeneratedImage: async (input, options) => {
			calls.push(["prepare", input, options])
			return { result: { ok: true, outputs: [{ dataRelativePath: "creator-web/runs/job-1/0001.png", mimeType: "image/png", sha256: "b".repeat(64) }] }, tmpDir: "/tmp/job-1", destination: input.output }
		},
		commitGeneratedImage: async (prepared) => {
			calls.push(["commit", prepared])
			return prepared.result
		},
	}
	const creator = (await import("../../services/backend/domains/creator/index.js")).createCreatorDomain({
		db: ctx.db,
		shell: ctx.creator ? { request: ctx.creator.authority } : null,
		ai,
		enqueueJob: (input) => { ctx.queued.push(input); return { id: input.id } },
	})
	const result = await creator.runCharacter({
		backend: "web",
		jobId: "job-1",
		characterName: "Mango Fox",
		stylePrompt: "orange fox",
		referenceImage: { mimeType: "image/png", dataBase64: "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+j3egAAAAASUVORK5CYII=" },
	}, { job: { id: "job-1" }, tmpDir: "/tmp/job-1", report() {}, finalize: async (fn) => fn() })
	assert.equal(result.run.status, "ready_for_review")
	assert.equal(result.run.mode, "web-image")
	assert.equal(result.run.state.generatedImage.outputs[0].dataRelativePath, "creator-web/runs/job-1/0001.png")
	assert.equal(calls[0][0], "input")
	assert.equal(calls.at(-1)[0], "commit")
})

test("Backend web Creator submits a retained reference and the complete quality-first pet task", async (t) => {
	const ctx = await fixture()
	t.after(() => ctx.db.close())
	const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), "openpet-creator-backend-flow-"))
	t.after(() => fs.rmSync(dataDir, { recursive: true, force: true }))
	const calls = []
	const shellCalls = []
	const creator = (await import("../../services/backend/domains/creator/index.js")).createCreatorDomain({
		db: ctx.db,
		shell: { request: async (request) => {
			shellCalls.push(request)
			return { body: { type: "creator.result", operation: request.operation, ok: true, result: { run: { runId: "run-web-1", mode: "full-pet", status: "imported" } } } }
		} },
		creatorDataDir: () => dataDir,
		runPluginCommand: async (command, payload) => {
			calls.push({ command, payload })
			return command === "create-run"
				? { run: { runId: "run-web-1", status: "draft" } }
				: { run: { runId: "run-web-1", status: "awaiting_identity_review", creatorExecution: "backend" }, message: "Identity candidates ready" }
		},
	})
	const result = await creator.runCharacter({
		backend: "web",
		characterName: "Mango Fox",
		stylePrompt: "orange fox",
		referenceImage: { mimeType: "image/png", fileName: "fox.png", dataBase64: "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+j3egAAAAASUVORK5CYII=" },
	})
	assert.deepEqual(calls.map(({ command }) => command), ["create-run", "run-step"])
	assert.equal(calls[0].payload.creatorExecution, "backend")
	assert.equal(calls[0].payload.generationTask.mode, "full-pet")
	assert.equal(calls[0].payload.generationTask.pipeline, "quality-first-v1")
	assert.deepEqual(calls[0].payload.generationTask.actions.map(({ actionId }) => actionId), ["idle", "running-right", "running-left", "waving", "jumping", "failed", "waiting", "running", "review"])
	const referencePath = path.join(dataDir, calls[0].payload.referenceImage.relativePath)
	assert.equal(fs.existsSync(referencePath), true)
	assert.equal(result.run.id, "run-web-1")
	assert.equal(result.run.state.creatorExecution, "backend")
	await creator.runWorkflow({ runId: "run-web-1", operation: "import-actions", activate: true })
	assert.equal(shellCalls.at(-1).operation, "import-actions")
	const persistedLastRun = await creator.getLastRun()
	assert.equal(persistedLastRun.backendLastRun.id, "run-web-1")
	assert.equal(persistedLastRun.backendLastRun.state.creatorExecution, "backend")
})

test("Backend web Creator can continue from a hash-verified generated image artifact", async (t) => {
	const ctx = await fixture()
	t.after(() => ctx.db.close())
	const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), "openpet-creator-generated-reference-"))
	const pluginDataDir = fs.mkdtempSync(path.join(os.tmpdir(), "openpet-creator-generated-reference-plugin-"))
	t.after(() => fs.rmSync(dataDir, { recursive: true, force: true }))
	t.after(() => fs.rmSync(pluginDataDir, { recursive: true, force: true }))
	const { createAiService, toDiskWebRelativePath } = require("../../services/backend/domains/ai/image-generation.js")
	const bytes = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10, 1, 2, 3])
	const relativePath = "creator-web/runs/image-generate:123e4567-e89b-12d3-a456-426614174000/0001.png"
	const outputPath = path.join(dataDir, toDiskWebRelativePath(relativePath))
	fs.mkdirSync(path.dirname(outputPath), { recursive: true })
	fs.writeFileSync(outputPath, bytes)
	const ai = createAiService({
		settings: { read: () => ({ version: 1, values: { models: { imageGeneration: {} } } }), patch: () => ({}) },
		secrets: { get: () => "" },
		userDataDir: dataDir,
	})
	const calls = []
	const creator = (await import("../../services/backend/domains/creator/index.js")).createCreatorDomain({
		db: ctx.db,
		ai,
		creatorDataDir: () => pluginDataDir,
		runPluginCommand: async (command, payload) => {
			calls.push({ command, payload })
			return command === "create-run"
				? { run: { runId: "run-generated-1", status: "draft" } }
				: { run: { runId: "run-generated-1", status: "awaiting_identity_review", creatorExecution: "backend" } }
		},
	})
	const sha256 = require("node:crypto").createHash("sha256").update(bytes).digest("hex")
	assert.deepEqual([...creator.referencedImageContentHashes()], [])
	const result = await creator.runCharacter({
		backend: "web",
		characterName: "Mango Fox",
		stylePrompt: "orange fox",
		generatedImage: { relativePath, sha256 },
	})
	assert.deepEqual(calls.map(({ command }) => command), ["create-run", "run-step"])
	assert.equal(result.run.id, "run-generated-1")
	assert.deepEqual([...creator.referencedImageContentHashes()], [sha256])
	const reference = calls[0].payload.referenceImage
	assert.equal(reference.fileName, "0001.png")
	assert.deepEqual(fs.readFileSync(path.join(pluginDataDir, reference.relativePath)), bytes)
	await assert.rejects(() => creator.runCharacter({
		backend: "web",
		characterName: "Mango Fox",
		stylePrompt: "orange fox",
		generatedImage: { relativePath, sha256: "0".repeat(64) },
	}), /changed after preview/)
})

test("Backend Creator refuses to stage browser references through a symlink", async (t) => {
	const ctx = await fixture()
	t.after(() => ctx.db.close())
	const pluginDataDir = fs.mkdtempSync(path.join(os.tmpdir(), "openpet-creator-reference-symlink-plugin-"))
	const outsideDir = fs.mkdtempSync(path.join(os.tmpdir(), "openpet-creator-reference-symlink-outside-"))
	t.after(() => fs.rmSync(pluginDataDir, { recursive: true, force: true }))
	t.after(() => fs.rmSync(outsideDir, { recursive: true, force: true }))
	fs.symlinkSync(outsideDir, path.join(pluginDataDir, "incoming"), process.platform === "win32" ? "junction" : "dir")
	let pluginCalls = 0
	const creator = (await import("../../services/backend/domains/creator/index.js")).createCreatorDomain({
		db: ctx.db,
		creatorDataDir: () => pluginDataDir,
		runPluginCommand: async () => { pluginCalls += 1; return { run: { runId: "unexpected", status: "draft" } } },
	})
	await assert.rejects(() => creator.runCharacter({
		backend: "web",
		characterName: "Mango Fox",
		stylePrompt: "orange fox",
		referenceImage: { mimeType: "image/png", dataBase64: Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]).toString("base64") },
	}), /staging directory is invalid/)
	assert.equal(pluginCalls, 0)
	assert.deepEqual(fs.readdirSync(outsideDir), [])
})

test("Backend Creator verifies retained recovery bundles without calling a nonexistent plugin command", async (t) => {
	const ctx = await fixture()
	t.after(() => ctx.db.close())
	const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), "openpet-creator-recovery-"))
	t.after(() => fs.rmSync(dataDir, { recursive: true, force: true }))
	const calls = []
	const runId = "run-web-recovery"
	const recoveryRelativePath = `runs/${runId}/recovery/recovery.json`
	const recoveryBody = JSON.stringify({ version: 1, runId, files: [] })
	const recoveryHash = require("node:crypto").createHash("sha256").update(recoveryBody).digest("hex")
	const recoveryPath = path.join(dataDir, recoveryRelativePath)
	fs.mkdirSync(path.dirname(recoveryPath), { recursive: true })
	fs.writeFileSync(recoveryPath, recoveryBody)
	fs.writeFileSync(path.join(dataDir, "runs", runId, "run.json"), JSON.stringify({
		runId,
		qualityFirst: { recovery: { relativePath: recoveryRelativePath, sha256: recoveryHash } },
	}))
	const creator = (await import("../../services/backend/domains/creator/index.js")).createCreatorDomain({
		db: ctx.db,
		creatorDataDir: () => dataDir,
		runPluginCommand: async (command) => {
			calls.push(command)
			if (command === "create-run") return { run: { runId, status: "draft" } }
			if (command === "run-step") return { run: { runId, status: "recovery-required", creatorExecution: "backend" } }
			throw new Error(`Creator Studio command is not declared: ${command}`)
		},
	})
	await creator.runCharacter({
		backend: "web",
		characterName: "Mango Fox",
		stylePrompt: "orange fox",
		referenceImage: { mimeType: "image/png", dataBase64: "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+j3egAAAAASUVORK5CYII=" },
	})
	const result = await creator.runExport({ runId }, { finalize: async (commit) => commit() })
	assert.deepEqual(calls, ["create-run", "run-step"])
	assert.equal(result.ok, true)
	assert.equal(result.code, "recovery_bundle_ready")
	assert.equal(result.runId, runId)
	assert.equal(result.relativePath, recoveryRelativePath)
	assert.equal(result.sha256, recoveryHash)
	assert.equal(result.byteSize, Buffer.byteLength(recoveryBody))
	assert.equal(result.run.state.creatorExecution, "backend")
})

test("Backend Creator retry progress does not lock the new Job to the prior run's terminal percentage", async (t) => {
	const ctx = await fixture()
	t.after(() => ctx.db.close())
	t.mock.timers.enable({ apis: ["setInterval"] })
	const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), "openpet-creator-retry-progress-"))
	t.after(() => fs.rmSync(dataDir, { recursive: true, force: true }))
	const runId = "run-retry-progress"
	const runDir = path.join(dataDir, "runs", runId)
	fs.mkdirSync(runDir, { recursive: true })
	const runPath = path.join(runDir, "run.json")
	const writeRun = (status, phase, actionResults = {}) => fs.writeFileSync(runPath, JSON.stringify({
		runId, status, currentStep: "idle", qualityFirst: { phase, actionResults },
	}))
	writeRun("recovery-required", "recovery-required")
	const frames = []
	const { createProgressThrottle } = await import("../../services/backend/jobs/progress.js")
	const throttle = createProgressThrottle({ onEmit: (frame) => frames.push(frame) })
	const creator = (await import("../../services/backend/domains/creator/index.js")).createCreatorDomain({
		db: ctx.db,
		creatorDataDir: () => dataDir,
		runPluginCommand: async () => {
			writeRun("generating", "generating-idle")
			t.mock.timers.tick(1_500)
			assert.equal(frames.at(-1).percent, 30)
			assert.notEqual(frames.at(-1).phase, "资产恢复")
			writeRun("generating", "repairing-final-package", Object.fromEntries(
				["idle", "running-right", "running-left", "waving", "jumping", "failed", "waiting", "review"].map(id => [id, { ok: true }]),
			))
			t.mock.timers.tick(1_500)
			assert.equal(frames.at(-1).percent, 90)
			assert.equal(frames.at(-1).phase, "最终包动作返修")
			return { run: { runId, status: "ready_for_review", creatorExecution: "backend" } }
		},
	})
	await creator.runWorkflow({ runId, operation: "retry-action", actionId: "idle" }, { report: throttle.report })
})

test("Backend Creator retries force a fresh Hatch budget window", async (t) => {
	const ctx = await fixture()
	t.after(() => ctx.db.close())
	const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), "openpet-creator-retry-budget-window-"))
	t.after(() => fs.rmSync(dataDir, { recursive: true, force: true }))
	const runId = "run-retry-budget-window"
	const renewals = []
	const creator = (await import("../../services/backend/domains/creator/index.js")).createCreatorDomain({
		db: ctx.db,
		creatorDataDir: () => dataDir,
		runPluginCommand: async () => ({ run: { runId, status: "ready_for_review", creatorExecution: "backend" } }),
		hatchPetAgent: () => ({ renewBudgetWindow: (input) => { renewals.push(input) } }),
	})

	await creator.runWorkflow({ runId, operation: "retry-action", actionId: "idle" })

	assert.deepEqual(renewals, [{ runId, reason: "retry-action", force: true }])
})

test("Backend Creator validates and forwards creationMode & decomposeBackend for fixture rig runs", async (t) => {
	const ctx = await fixture()
	t.after(() => ctx.db.close())
	assert.throws(
		() => ctx.creator.enqueueCharacter({ characterName: "Cat", creationMode: "bogus-mode" }),
		/creationMode is invalid/i,
	)
	assert.throws(
		() => ctx.creator.enqueueCharacter({ characterName: "Cat", creationMode: "live2d-rig", decomposeBackend: "bogus-backend" }),
		/decomposeBackend is invalid/i,
	)
	const queued = ctx.creator.enqueueCharacter({
		characterName: "RigCat",
		creationMode: "live2d-rig",
		decomposeBackend: "fixture",
	})
	assert.equal(ctx.queued[0].input.creationMode, "live2d-rig")
	assert.equal(ctx.queued[0].input.decomposeBackend, "fixture")
	assert.ok(queued.jobId)

	const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), "openpet-creator-rig-fixture-"))
	t.after(() => fs.rmSync(dataDir, { recursive: true, force: true }))
	const pluginCalls = []
	const backendCreator = (await import("../../services/backend/domains/creator/index.js")).createCreatorDomain({
		db: ctx.db,
		creatorDataDir: () => dataDir,
		runPluginCommand: async (command, payload) => {
			pluginCalls.push({ command, payload })
			if (command === "create-run") {
				return { run: { runId: "rig-run-1", status: "confirmed", creationMode: payload.creationMode, decomposeBackend: payload.decomposeBackend } }
			}
			if (command === "run-step") {
				return {
					message: "rig ready",
					run: {
						runId: "rig-run-1",
						status: "ready_for_review",
						creationMode: payload.creationMode,
						decomposeBackend: payload.decomposeBackend,
					},
				}
			}
			throw new Error(`unexpected command: ${command}`)
		},
	})
	const result = await backendCreator.runCharacter({
		backend: "backend",
		characterName: "RigCat",
		creationMode: "live2d-rig",
		decomposeBackend: "fixture",
	})
	assert.equal(pluginCalls[0].command, "create-run")
	assert.equal(pluginCalls[0].payload.creationMode, "live2d-rig")
	assert.equal(pluginCalls[0].payload.decomposeBackend, "fixture")
	assert.equal(pluginCalls[0].payload.generationTask.creationMode, "live2d-rig")
	assert.equal(pluginCalls[0].payload.generationTask.decomposeBackend, "fixture")
	assert.equal(pluginCalls[1].command, "run-step")
	assert.equal(pluginCalls[1].payload.creationMode, "live2d-rig")
	assert.equal(pluginCalls[1].payload.decomposeBackend, "fixture")
	assert.equal(result.run.status, "ready_for_review")
})
