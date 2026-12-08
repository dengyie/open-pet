"use strict"

const assert = require("node:assert/strict")
const { spawn } = require("node:child_process")
const { EventEmitter } = require("node:events")
const fs = require("node:fs")
const { createServer } = require("node:http")
const os = require("node:os")
const path = require("node:path")
const { describe, it } = require("node:test")

describe("Wave 2B · Jobs queue, runner, recovery, state-machine, progress", () => {
	it("applies per-group default queue timeouts and honors explicit queueTimeoutMs", async () => {
		const [{ createQueue }, { createJobsRepository }, { migrate }, { openDatabase }] = await Promise.all([
			import("../../services/backend/jobs/queue.js"),
			import("../../services/backend/store/repositories/jobs.js"),
			import("../../services/backend/store/migrate.js"),
			import("../../services/backend/store/db.js"),
		])
		const db = await openDatabase({ file: ":memory:" })
		try {
			migrate({ db })
			let currentNow = 0
			const repo = createJobsRepository({ db, now: () => currentNow })
			const emitted = []
			const queue = createQueue({
				repo,
				now: () => currentNow,
				tickMs: 60_000,
				emit: (name, payload) => emitted.push({ name, payload }),
			})
			try {
				queue.enqueue({ id: "other-job", kind: "about.check-updates", input: {} })
				queue.enqueue({ id: "image-job", kind: "image.generate", input: {} })
				queue.enqueue({ id: "creator-job", kind: "creator.workflow", input: {} })

				currentNow = 30_000
				assert.deepEqual(queue.expire().map((j) => j.id), ["other-job"])
				assert.equal(repo.byId("image-job").status, "queued")
				assert.equal(repo.byId("creator-job").status, "queued")

				currentNow = 10 * 60_000 - 1
				assert.equal(queue.expire().length, 0)
				currentNow = 10 * 60_000
				assert.deepEqual(queue.expire().map((j) => j.id), ["image-job"])
				assert.equal(repo.byId("creator-job").status, "queued")

				currentNow = 30 * 60_000 - 1
				assert.equal(queue.expire().length, 0)
				currentNow = 30 * 60_000
				assert.deepEqual(queue.expire().map((j) => j.id), ["creator-job"])
				assert.equal(emitted.length, 3)
				assert.deepEqual(emitted.map((e) => e.payload), [
					{ jobId: "other-job", reason: "queue-timeout" },
					{ jobId: "image-job", reason: "queue-timeout" },
					{ jobId: "creator-job", reason: "queue-timeout" },
				])
			} finally {
				queue.stop()
			}
		} finally {
			db.close()
		}
	})

	it("pauses and resumes queue intake without expiring jobs during suspend", async () => {
		const [{ createQueue }, { createJobsRepository }, { migrate }, { openDatabase }] = await Promise.all([
			import("../../services/backend/jobs/queue.js"),
			import("../../services/backend/store/repositories/jobs.js"),
			import("../../services/backend/store/migrate.js"),
			import("../../services/backend/store/db.js"),
		])
		const db = await openDatabase({ file: ":memory:" })
		try {
			migrate({ db })
			let currentNow = 1_000
			const repo = createJobsRepository({ db, now: () => currentNow })
			const queue = createQueue({ repo, now: () => currentNow, tickMs: 60_000 })
			try {
				queue.enqueue({ id: "pause-job", kind: "about.check-updates", input: {} })
				queue.pause()
				assert.equal(queue.stats().paused, true)
				assert.equal(queue.next(), null)

				currentNow = 100_000
				assert.deepEqual(queue.expire(), [])
				assert.equal(repo.byId("pause-job").status, "queued")

				queue.resume()
				assert.equal(queue.stats().paused, false)
				assert.deepEqual(queue.expire(), [])
				assert.equal(queue.next().id, "pause-job")
			} finally {
				queue.stop()
			}
		} finally {
			db.close()
		}
	})

	it("emits job.canceled once with { jobId, reason } when runner cancels a queued job", async () => {
		const [{ createQueue }, { createRunner }, { createJobsRepository }, { migrate }, { openDatabase }] = await Promise.all([
			import("../../services/backend/jobs/queue.js"),
			import("../../services/backend/jobs/runner.js"),
			import("../../services/backend/store/repositories/jobs.js"),
			import("../../services/backend/store/migrate.js"),
			import("../../services/backend/store/db.js"),
		])
		const db = await openDatabase({ file: ":memory:" })
		try {
			migrate({ db })
			const events = []
			const emit = (name, payload) => events.push({ name, payload })
			const repo = createJobsRepository({ db, now: () => 1_000 })
			const queue = createQueue({ repo, tickMs: 60_000, emit })
			const runner = createRunner({ repo, queue, emit, handlers: {} })
			try {
				queue.enqueue({ id: "queued-1", kind: "about.check-updates", input: {} })
				const canceled = await runner.cancel("queued-1")
				assert.equal(canceled.status, "canceled")
				assert.deepEqual(events, [
					{ name: "job.canceled", payload: { jobId: "queued-1", reason: "queued-cancel" } },
				])
			} finally {
				await runner.shutdown()
				queue.stop()
			}
		} finally {
			db.close()
		}
	})

	it("terminateProcess resolves promptly on child exit instead of sleeping SIGKILL_DELAY_MS", async () => {
		const { createRunner, SIGKILL_DELAY_MS } = await import("../../services/backend/jobs/runner.js")
		let job = { id: "fast-exit", kind: "plugin.command", status: "running", input: {}, progress: null }
		const repo = {
			byId: () => job,
			setProgress: (_id, progress) => { job = { ...job, progress }; return job },
			finish: (_id, { status, result }) => { job = { ...job, status, result }; return job },
		}
		const signals = []
		let child
		const runner = createRunner({
			repo,
			queue: { next: () => null, release: () => null },
			signalTree: (proc, sig) => {
				signals.push(sig)
				proc.kill("SIGKILL")
			},
			handlers: {
				"plugin.command": async ({ registerProcess, signal }) => {
					child = spawn(process.execPath, ["-e", "setInterval(() => {}, 1000)"], { stdio: "ignore" })
					registerProcess(child)
					await new Promise((_resolve, reject) => {
						signal.addEventListener("abort", () => reject(new Error("aborted")), { once: true })
					})
				},
			},
		})

		const running = runner.run(job)
		while (!child) await new Promise((r) => setImmediate(r))
		const startedAt = Date.now()
		const canceled = await runner.cancel(job.id)
		await running
		const elapsed = Date.now() - startedAt
		assert.equal(canceled.status, "canceled")
		assert.deepEqual(signals, ["SIGTERM"])
		assert.ok(elapsed < SIGKILL_DELAY_MS - 500, `expected prompt exit, took ${elapsed}ms`)
		await runner.shutdown()
	})

	it("treats all creator.* and sprite.* kinds as transient inputs in state-machine and recovery, passing limit: 1_000", async () => {
		const [{ canRetry, TRANSIENT_INPUT_KINDS }, { recoverJobs }, { createJobsRepository }, { migrate }, { openDatabase }] = await Promise.all([
			import("../../services/backend/jobs/state-machine.js"),
			import("../../services/backend/jobs/recovery.js"),
			import("../../services/backend/store/repositories/jobs.js"),
			import("../../services/backend/store/migrate.js"),
			import("../../services/backend/store/db.js"),
		])
		const creatorKinds = ["creator.character", "creator.workflow", "creator.export", "sprite.generate", "sprite.evaluate"]
		for (const kind of creatorKinds) {
			assert.equal(TRANSIENT_INPUT_KINDS.has(kind), true)
			assert.equal(canRetry({ status: "interrupted", kind, input: { redacted: true }, attempt: 1, maxAttempts: 2 }), false)
		}

		const listCalls = []
		const fakeRepo = {
			list(options) { listCalls.push(options); return [] },
			finish() {},
			transition() {},
		}
		recoverJobs({ repo: fakeRepo })
		assert.deepEqual(listCalls, [
			{ status: "running", limit: 1_000 },
			{ status: "queued", limit: 1_000 },
		])

		const db = await openDatabase({ file: ":memory:" })
		try {
			migrate({ db })
			const repo = createJobsRepository({ db, now: () => 1_000 })
			for (const kind of creatorKinds) {
				repo.insert({ id: `queued-${kind}`, kind, input: { redacted: true, summary: kind } })
			}
			const result = recoverJobs({ repo })
			assert.deepEqual(result.requeued, [])
			assert.equal(result.interrupted.length, creatorKinds.length)
			for (const kind of creatorKinds) {
				assert.equal(repo.byId(`queued-${kind}`).status, "interrupted")
			}
		} finally {
			db.close()
		}
	})

	it("allows NO_PROGRESS_PERCENT = -1 without tripping the monotonic progress guard", async () => {
		const { createProgressThrottle, NO_PROGRESS_PERCENT } = await import("../../services/backend/jobs/progress.js")
		let now = 0
		const emitted = []
		const throttle = createProgressThrottle({ onEmit: (frame) => emitted.push(frame), now: () => now })

		throttle.report({ phase: "rendering", percent: 40 })
		now = 600
		throttle.report({ phase: "waiting", percent: NO_PROGRESS_PERCENT })
		now = 1_200
		throttle.report({ phase: "waiting", percent: 30 })
		now = 1_800
		throttle.report({ phase: "waiting", percent: 50 })

		assert.deepEqual(emitted, [
			{ phase: "rendering", percent: 40 },
			{ phase: "waiting", percent: NO_PROGRESS_PERCENT },
			{ phase: "waiting", percent: 50 },
		])
	})
})

describe("Wave 2B · SSE hub and routes", () => {
	it("replays buffered events after Last-Event-ID matching topics and preserves live stream", async () => {
		const [{ createEventHub, MAX_REPLAY_EVENTS }, { registerEventRoutes }, { createRouter }] = await Promise.all([
			import("../../services/backend/events/hub.js"),
			import("../../services/backend/routes/events.js"),
			import("../../services/backend/http/router.js"),
		])
		assert.equal(MAX_REPLAY_EVENTS, 200)
		const hub = createEventHub({ heartbeatMs: 60_000 })
		const id1 = hub.publish("job.created", { jobId: "j1" })
		const id2 = hub.publish("settings.changed", { paths: ["pet.scale"], version: 1 })
		const id3 = hub.publish("job.succeeded", { jobId: "j1" })
		const id4 = hub.publish("backend.degraded", { reason: "test" })
		assert.equal(id2, id1 + 1)
		assert.equal(id3, id2 + 1)
		assert.equal(id4, id3 + 1)

		const router = createRouter({ basePath: "/api/v1" })
		registerEventRoutes({ router, hub })
		const server = createServer((req, res) => void router.handle(req, res))
		await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve))
		try {
			const port = server.address().port
			const ac = new AbortController()
			const res = await fetch(`http://127.0.0.1:${port}/api/v1/events?topics=jobs`, {
				headers: { "last-event-id": String(id1) },
				signal: ac.signal,
			})
			assert.equal(res.status, 200)
			const reader = res.body.getReader()
			const decoder = new TextDecoder()
			let text = ""
			const readUntil = async (predicate) => {
				for (let i = 0; i < 30 && !predicate(text); i += 1) {
					const { value, done } = await reader.read()
					if (done) break
					text += decoder.decode(value, { stream: true })
				}
			}
			await readUntil((t) => t.includes("backend.degraded"))
			assert.doesNotMatch(text, /event: job\.created/)
			assert.doesNotMatch(text, /event: settings\.changed/)
			assert.match(text, /event: job\.succeeded/)
			assert.match(text, /event: backend\.degraded/)

			hub.publish("job.progress", { jobId: "j2", percent: 50 })
			await readUntil((t) => t.includes("job.progress"))
			assert.match(text, /event: job\.progress/)
			ac.abort()
		} finally {
			hub.closeAll()
			await new Promise((resolve) => server.close(resolve))
		}
	})

	it("bounds the replay ring buffer to 200 events", async () => {
		const { createEventHub, MAX_REPLAY_EVENTS } = await import("../../services/backend/events/hub.js")
		const hub = createEventHub({ heartbeatMs: 60_000 })
		for (let i = 1; i <= MAX_REPLAY_EVENTS + 25; i += 1) {
			hub.publish("job.created", { index: i })
		}
		const sink = { writes: [], write(v) { this.writes.push(v); return true }, end() {} }
		const sub = hub.subscribe({ topics: ["jobs"], sink, lastEventId: "0" })
		assert.equal(sink.writes.length, MAX_REPLAY_EVENTS)
		assert.match(sink.writes[0], /"index":26/)
		assert.match(sink.writes.at(-1), /"index":225/)
		sub.unsubscribe()
	})

	it("unsubscribes on res close and res error", async () => {
		const [{ createEventHub }, { registerEventRoutes }] = await Promise.all([
			import("../../services/backend/events/hub.js"),
			import("../../services/backend/routes/events.js"),
		])
		const hub = createEventHub({ heartbeatMs: 60_000 })
		let handler
		const fakeRouter = {
			register() {},
			get(_path, fn) { handler = fn },
		}
		registerEventRoutes({ router: fakeRouter, hub })

		for (const eventName of ["close", "error"]) {
			const req = new EventEmitter()
			req.headers = {}
			const res = new EventEmitter()
			res.writeHead = () => {}
			res.write = () => true
			res.end = () => {}
			handler({ query: {}, req, res })
			assert.equal(hub.stats().clients, 1)
			res.emit(eventName, new Error("boom"))
			assert.equal(hub.stats().clients, 0)
		}
	})

	it("uses firstDroppedAt as since in system.events-dropped and tracks overflow shifts in reportDrops", async () => {
		const { createEventHub, MAX_BUFFERED_FRAMES } = await import("../../services/backend/events/hub.js")
		let currentNow = 10_000
		let drain
		const sink = {
			writes: [],
			blocked: true,
			write(v) { this.writes.push(v); return !this.blocked },
			once(event, cb) { if (event === "drain") drain = cb },
			end() {},
		}
		const hub = createEventHub({ now: () => currentNow, heartbeatMs: 60_000 })
		hub.subscribe({ topics: ["logs"], sink })

		for (let i = 0; i <= MAX_BUFFERED_FRAMES; i += 1) {
			hub.publish("log.appended", { i })
		}
		currentNow = 12_345
		hub.publish("log.appended", { i: "overflow-1" })
		currentNow = 20_000
		hub.publish("log.appended", { i: "overflow-2" })
		currentNow = 30_000
		sink.blocked = false
		drain()

		const joined = sink.writes.join("")
		assert.match(joined, /event: system\.events-dropped/)
		const expectedSince = new Date(12_345).toISOString()
		assert.equal(joined.includes(`"since":"${expectedSince}"`), true, `expected since=${expectedSince} in ${joined.slice(-300)}`)
		assert.equal(joined.includes(`"dropped":2`), true)
	})
})

describe("Wave 2B · SQLite, Storage, Middleware, Secrets, Domains", () => {
	it("allows multiple :memory: databases to coexist while keeping single-writer lock on files", async () => {
		const { openDatabase } = await import("../../services/backend/store/db.js")
		const db1 = await openDatabase({ file: ":memory:" })
		const db2 = await openDatabase({ file: ":memory:" })
		try {
			db1.exec("CREATE TABLE t (v TEXT); INSERT INTO t VALUES ('one');")
			db2.exec("CREATE TABLE t (v TEXT); INSERT INTO t VALUES ('two');")
			assert.equal(db1.prepare("SELECT v FROM t").get().v, "one")
			assert.equal(db2.prepare("SELECT v FROM t").get().v, "two")
		} finally {
			db1.close()
			db2.close()
		}
	})

	it("logs repository trims in batches without NOT IN on every insert while preserving 5000 cap", async () => {
		const [{ openDatabase }, { migrate }, { createLogsRepository, PLUGIN_LOG_MAX_PER_PLUGIN }] = await Promise.all([
			import("../../services/backend/store/db.js"),
			import("../../services/backend/store/migrate.js"),
			import("../../services/backend/store/repositories/logs.js"),
		])
		const db = await openDatabase({ file: ":memory:" })
		try {
			migrate({ db })
			let deleteCalls = 0
			const wrappedDb = {
				...db,
				prepare(sql) {
					const stmt = db.prepare(sql)
					if (sql.startsWith("DELETE FROM plugin_logs")) {
						return { ...stmt, run: (...args) => { deleteCalls += 1; return stmt.run(...args) } }
					}
					return stmt
				},
			}
			const logs = createLogsRepository({ db: wrappedDb, now: () => 1_000 })
			for (let i = 0; i < PLUGIN_LOG_MAX_PER_PLUGIN; i += 1) {
				logs.appendPlugin({ pluginId: "demo", level: "info", message: `m-${i}` })
			}
			assert.equal(deleteCalls, 0)
			logs.appendPlugin({ pluginId: "demo", level: "info", message: "m-5000" })
			assert.equal(deleteCalls, 1)
			assert.equal(db.prepare("SELECT COUNT(*) AS count FROM plugin_logs WHERE plugin_id = 'demo'").get().count, PLUGIN_LOG_MAX_PER_PLUGIN)
		} finally {
			db.close()
		}
	})

	it("jobs repository maps duplicate id primary key violation to CONFLICT 409 and resource lock to LOCKED 423", async () => {
		const [{ openDatabase }, { migrate }, { createJobsRepository }] = await Promise.all([
			import("../../services/backend/store/db.js"),
			import("../../services/backend/store/migrate.js"),
			import("../../services/backend/store/repositories/jobs.js"),
		])
		const db = await openDatabase({ file: ":memory:" })
		try {
			migrate({ db })
			const repo = createJobsRepository({ db, now: () => 1_000 })
			repo.insert({ id: "dup-id", kind: "about.check-updates", resourceKey: "res:a", input: {} })
			assert.throws(
				() => repo.insert({ id: "dup-id", kind: "about.check-updates", resourceKey: "res:a", input: {} }),
				(err) => err.code === "CONFLICT" && err.status === 409,
			)
			assert.throws(
				() => repo.insert({ id: "other-id", kind: "about.check-updates", resourceKey: "res:a", input: {} }),
				(err) => err.code === "LOCKED" && err.status === 423,
			)
		} finally {
			db.close()
		}
	})

	it("routes/settings and routes/pet-packs treat ctx.body === null identically to undefined for empty-body POSTs", async () => {
		const [{ createRouter }, middleware, { registerSettingsRoutes }, { registerPetPackRoutes }] = await Promise.all([
			import("../../services/backend/http/router.js"),
			import("../../services/backend/http/middleware.js"),
			import("../../services/backend/routes/settings.js"),
			import("../../services/backend/routes/pet-packs.js"),
		])
		const router = createRouter({ basePath: "/api/v1" })
		router.use(middleware.requestId())
		router.use(middleware.errorBoundary())
		router.use((ctx, next) => {
			ctx.body = null
			return next()
		})
		registerSettingsRoutes({
			router,
			store: { read: () => ({ version: 1, values: {} }), patch: () => ({ version: 1, changedPaths: [] }) },
			commands: { importCursor: async () => ({ canceled: true }) },
		})
		registerPetPackRoutes(router, {
			packs: {
				list: async () => ({ activePackId: "a", packs: [] }),
				export: (id) => ({ jobId: `export:${id}` }),
			},
		})
		const server = createServer((req, res) => void router.handle(req, res))
		await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve))
		try {
			const base = `http://127.0.0.1:${server.address().port}/api/v1`
			const cursorRes = await fetch(`${base}/settings/cursor/import`, { method: "POST" })
			assert.equal(cursorRes.status, 200)
			const exportRes = await fetch(`${base}/pet-packs/demo/export`, { method: "POST" })
			assert.equal(exportRes.status, 202)
		} finally {
			await new Promise((resolve) => server.close(resolve))
		}
	})

	it("routes/health clears runtime.db to null when migrateFromJson fails and deletes DB", async () => {
		const { initializeBackendRuntime } = await import("../../services/backend/routes/health.js")
		let closed = false
		const runtime = { degraded: false, degradedReason: null, db: null }
		await initializeBackendRuntime({
			runtime,
			userDataDir: os.tmpdir(),
			deps: {
				createSettingsStore: () => ({}),
				openDatabase: async () => ({ driverName: "node:sqlite", close() { closed = true } }),
				needsJsonImport: () => true,
				migrate: () => {},
				migrateFromJson: async () => {
					closed = true
					throw new Error("corrupt json")
				},
				createJobsRepository: () => ({}),
				createLogsRepository: () => ({}),
				recoverJobs: () => ({}),
			},
			bind: async () => {},
		})
		assert.equal(runtime.degraded, true)
		assert.equal(closed, true)
		assert.equal(runtime.db, null)
	})

	it("middleware RETRYABLE_ERROR_CODES aligns with @openpet/contracts", async () => {
		const [{ RETRYABLE_ERROR_CODES }, contracts] = await Promise.all([
			import("../../services/backend/http/middleware.js"),
			import("@openpet/contracts"),
		])
		assert.deepEqual([...RETRYABLE_ERROR_CODES].sort(), [...contracts.RETRYABLE_ERROR_CODES].sort())
	})

	it("provider-keys serializes set/clear per providerId", async () => {
		const { createProviderKeyStore } = await import("../../services/backend/secrets/provider-keys.js")
		const persisted = []
		let releaseFirst
		const firstGate = new Promise((resolve) => { releaseFirst = resolve })
		let callCount = 0
		const store = createProviderKeyStore({
			persist: async (change) => {
				callCount += 1
				if (callCount === 1) await firstGate
				persisted.push(change)
			},
		})
		const first = store.set("openai", "key-first")
		const second = store.set("openai", "key-second")
		const third = store.clear("openai")
		await new Promise((resolve) => setTimeout(resolve, 15))
		assert.equal(persisted.length, 0)
		releaseFirst()
		await Promise.all([first, second, third])
		assert.deepEqual(persisted, [
			{ providerId: "openai", value: "key-first" },
			{ providerId: "openai", value: "key-second" },
			{ providerId: "openai", value: null },
		])
		assert.equal(store.get("openai"), "")
	})

	it("local-http rotateToken best-effort persists local-http.token when shell.request exists and works without shell", async () => {
		const { createLocalHttpManager } = await import("../../services/backend/domains/local-http.js")
		const noShell = createLocalHttpManager({ secrets: { localHttpToken: "init" } })
		assert.deepEqual(await noShell.rotateToken("new-no-shell"), { tokenConfigured: true, rotated: true })

		const sent = []
		const failingShell = createLocalHttpManager({
			secrets: { localHttpToken: "init" },
			shell: {
				request: async (msg, opts) => {
					sent.push({ msg, opts })
					throw new Error("shell offline")
				},
			},
		})
		assert.deepEqual(await failingShell.rotateToken("rotated-secret"), { tokenConfigured: true, rotated: true })
		assert.deepEqual(sent, [{
			msg: { type: "secrets.persist.request", providerId: "local-http.token", value: "rotated-secret" },
			opts: { expectedType: "secrets.persist.result" },
		}])
	})

	it("catalog.status() reads getDb() dynamically when DB is opened after construction", async () => {
		const { createCatalogService } = await import("../../services/backend/domains/catalog.js")
		let currentDb = null
		const catalog = createCatalogService({
			root: process.cwd(),
			db: currentDb,
			getDb: () => currentDb,
			shell: {
				request: async () => ({
					body: { type: "catalog.result", ok: true, result: { updatedAt: "2026-10-01T00:00:00.000Z" } },
				}),
			},
		})
		assert.equal((await catalog.status()).db, null)
		currentDb = { driverName: "node:sqlite" }
		assert.equal((await catalog.status()).db, "node:sqlite")
	})

	it("services/backend/index.js enforces Creator Studio ownership, relativePath fallback, getDb, coordinator, power handlers, and bounded aiChat dispose", () => {
		const src = fs.readFileSync(path.join(__dirname, "../../services/backend/index.js"), "utf8")
		assert.match(src, /getDb:\s*\(\)\s*=>\s*runtime\.db/)
		assert.match(src, /mutationCoordinator:\s*settingsMutationCoordinator/)
		assert.match(src, /assertCreatorStudioOwnership/)
		assert.match(src, /reference\?\.path\s*\|\|\s*resolve\(dataDir,\s*String\(reference\?\.relativePath\s*\|\|\s*""\)\)/)
		assert.match(src, /runtime\.queue\?\.pause\?\.\(\)/)
		assert.match(src, /runtime\.queue\?\.resume\?\.\(\)/)
		assert.match(src, /Promise\.race\([\s\S]*?runtime\.aiChat\.dispose\(\)[\s\S]*?1_500/)
	})
})
