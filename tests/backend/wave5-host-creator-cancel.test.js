"use strict"

const assert = require("node:assert/strict")
const { EventEmitter } = require("node:events")
const fs = require("node:fs")
const http = require("node:http")
const os = require("node:os")
const path = require("node:path")
const { test } = require("node:test")

const { connectRemoteBackend } = require("../../apps/desktop/src/sidecar/remote-backend")

function httpCall(address, reqPath, options = {}) {
	return new Promise((resolve, reject) => {
		const req = http.request({
			host: address.host,
			port: address.port,
			path: reqPath,
			method: options.method || "GET",
			headers: options.headers || {},
		}, (res) => {
			const chunks = []
			res.on("data", (chunk) => chunks.push(chunk))
			res.on("end", () => resolve({ status: res.statusCode, headers: res.headers, body: Buffer.concat(chunks).toString("utf8") }))
		})
		req.once("error", reject)
		if (options.rawBody !== undefined) req.end(options.rawBody)
		else if (options.body !== undefined) req.end(JSON.stringify(options.body))
		else req.end()
	})
}

test("Wave 1C: aborting Creator signal sends creator.cancel through shell-client with matching envelope id", async (t) => {
	const [{ openDatabase }, { migrate }, { createCreatorDomain }, { createShellClient }] = await Promise.all([
		import("../../services/backend/store/db.js"),
		import("../../services/backend/store/migrate.js"),
		import("../../services/backend/domains/creator/index.js"),
		import("../../services/backend/bridge/shell-client.js"),
	])
	const db = await openDatabase({ file: ":memory:" })
	migrate({ db })
	t.after(() => db.close())

	const sent = []
	const shell = createShellClient({
		send: (envelope, callback) => {
			sent.push(envelope)
			callback?.()
		},
	})
	t.after(() => shell.dispose())

	const creator = createCreatorDomain({ db, shell })
	const ac = new AbortController()
	const pending = creator.runCharacter(
		{ characterName: "CancelFox", stylePrompt: "clean fox" },
		{ signal: ac.signal },
	)

	await new Promise((resolve) => setImmediate(resolve))
	assert.equal(sent.length, 1)
	assert.equal(sent[0].body.type, "creator.request")
	assert.equal(sent[0].body.operation, "generate-character")

	const cancelReason = new Error("user cancelled generation")
	ac.abort(cancelReason)

	await assert.rejects(pending, (err) => err === cancelReason)
	assert.equal(sent.length, 2)
	assert.equal(sent[1].id, sent[0].id)
	assert.deepEqual(sent[1].body, { type: "creator.cancel" })
})

test("Wave 1C: Creator job handlers forward registerProcess into domain context", async () => {
	const { createCreatorJobHandlers } = await import("../../services/backend/jobs/handlers/creator.js")
	const captured = []
	const registerProcess = () => {}
	const creator = {
		getJobInput: () => ({ characterName: "Cat", stylePrompt: "fox" }),
		runCharacter: async (_input, context) => { captured.push(context.registerProcess); return { ok: true } },
		runWorkflow: async (_input, context) => { captured.push(context.registerProcess); return { ok: true } },
		runAction: async (_input, context) => { captured.push(context.registerProcess); return { ok: true } },
		runExport: async (_input, context) => { captured.push(context.registerProcess); return { ok: true } },
	}
	const handlers = createCreatorJobHandlers({ creator })
	const ac = new AbortController()
	for (const kind of ["creator.character", "creator.workflow", "creator.export", "sprite.generate", "sprite.evaluate"]) {
		await handlers[kind]({
			job: { id: `job-${kind}`, kind },
			signal: ac.signal,
			tmpDir: "/tmp",
			report() {},
			finalize: async (fn) => fn(),
			cancelWithResult: (x) => x,
			registerProcess,
		})
	}
	assert.equal(captured.length, 5)
	for (const fn of captured) assert.equal(fn, registerProcess)
})

test("Wave 1C: Backend runWorkflow reads diagnostics using run.id || run.runId", async (t) => {
	const [{ openDatabase }, { migrate }, { createCreatorDomain }] = await Promise.all([
		import("../../services/backend/store/db.js"),
		import("../../services/backend/store/migrate.js"),
		import("../../services/backend/domains/creator/index.js"),
	])
	const db = await openDatabase({ file: ":memory:" })
	migrate({ db })
	t.after(() => db.close())

	const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), "openpet-wave1c-diag-"))
	t.after(() => fs.rmSync(dataDir, { recursive: true, force: true }))
	const runId = "run-diag-1"
	const runDir = path.join(dataDir, "runs", runId)
	fs.mkdirSync(runDir, { recursive: true })
	fs.writeFileSync(path.join(runDir, "run.json"), JSON.stringify({
		runId,
		status: "ready_for_review",
		currentStep: "review",
		reviewStatus: "pending",
		importStatus: "not-imported",
	}))
	db.prepare("INSERT INTO creator_runs (id, owner, mode, status, state_json, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?)")
		.run(runId, "desktop", "full-pet", "awaiting_identity_review", JSON.stringify({ runId, creatorExecution: "backend" }), 1, 2)

	const creator = createCreatorDomain({
		db,
		creatorDataDir: () => dataDir,
		runPluginCommand: async () => ({ run: { runId, status: "ready_for_review", creatorExecution: "backend" } }),
	})
	const res = await creator.runWorkflow({ runId, operation: "accept-identity" })
	assert.ok(res.diagnostics, "diagnostics must be populated rather than null")
	assert.equal(res.diagnostics.runStatus, "ready_for_review")
})

test("Wave 1C: updateFlow maps duplicate flow name constraint errors to CONFLICT (409)", async (t) => {
	const [{ openDatabase }, { migrate }, { createCreatorDomain }] = await Promise.all([
		import("../../services/backend/store/db.js"),
		import("../../services/backend/store/migrate.js"),
		import("../../services/backend/domains/creator/index.js"),
	])
	const db = await openDatabase({ file: ":memory:" })
	migrate({ db })
	t.after(() => db.close())

	const creator = createCreatorDomain({
		db,
		shell: { request: async () => ({ body: { type: "creator.result", operation: "get-state", ok: true, result: {} } }) },
	})
	creator.createFlow({ name: "alpha" })
	const beta = creator.createFlow({ name: "beta" })
	assert.throws(
		() => creator.updateFlow(beta.id, { name: "alpha" }),
		(err) => err?.code === "CONFLICT" && err?.status === 409,
	)
})

test("Wave 1C: getAssetPreview checks file size via stat before calling readFileSync", async (t) => {
	const [{ openDatabase }, { migrate }, { createCreatorDomain }] = await Promise.all([
		import("../../services/backend/store/db.js"),
		import("../../services/backend/store/migrate.js"),
		import("../../services/backend/domains/creator/index.js"),
	])
	const db = await openDatabase({ file: ":memory:" })
	migrate({ db })
	t.after(() => db.close())

	const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), "openpet-wave1c-preview-"))
	t.after(() => fs.rmSync(dataDir, { recursive: true, force: true }))
	const runId = "run-oversize"
	const imgPath = path.join(dataDir, "runs", runId, "big.png")
	fs.mkdirSync(path.dirname(imgPath), { recursive: true })
	fs.writeFileSync(imgPath, Buffer.alloc(4 * 1024 * 1024 + 1, 0x41))

	const creator = createCreatorDomain({
		db,
		creatorDataDir: () => dataDir,
		runPluginCommand: async () => ({}),
	})

	const originalReadFileSync = fs.readFileSync
	let readTargetCalled = false
	fs.readFileSync = (targetPath, ...rest) => {
		if (String(targetPath).endsWith("big.png")) readTargetCalled = true
		return originalReadFileSync(targetPath, ...rest)
	}
	t.after(() => { fs.readFileSync = originalReadFileSync })

	await assert.rejects(
		() => creator.getAssetPreview({ runId, relativePath: `runs/${runId}/big.png` }),
		(err) => err?.code === "CONFLICT" && err?.status === 409,
	)
	assert.equal(readTargetCalled, false, "oversized preview file must not be read into memory")
})

test("Wave 1C: host proxy supports empty-body POST/DELETE, strips hop-by-hop headers, and aborts upstream on client disconnect", async (t) => {
	const { createBackendHost } = await import("../../services/backend/host.js")
	const root = fs.mkdtempSync(path.join(os.tmpdir(), "openpet-wave1c-host-proxy-"))
	t.after(() => fs.rmSync(root, { recursive: true, force: true }))

	const child = new EventEmitter()
	child.pid = 7001
	child.exitCode = null
	child.send = (envelope) => {
		if (envelope.body.type === "init") {
			setImmediate(() => child.emit("message", {
				v: 1,
				id: "ready",
				at: Date.now(),
				body: { type: "ready", port: 48_999, apiVersion: "v1", pid: child.pid, sessionToken: "proxy-session-token-01234567890123456789", startupMs: 1 },
			}))
		} else if (envelope.body.type === "shutdown") {
			child.exitCode = 0
			setImmediate(() => child.emit("exit", 0, "SIGTERM"))
		}
	}
	child.kill = () => {
		child.exitCode = 0
		setImmediate(() => child.emit("exit", 0, "SIGTERM"))
	}

	const fetchCalls = []
	let abortObserved = false
	let resolveSlowFetch
	const host = createBackendHost({
		port: 0,
		bridgePort: 48_351,
		backendPort: 48_352,
		dataDir: root,
		fork: () => child,
		fetchImpl: async (url, init) => {
			fetchCalls.push({ url, method: init.method, body: init.body, signal: init.signal })
			if (url.endsWith("/api/v1/slow")) {
				return new Promise((_resolve, reject) => {
					resolveSlowFetch = () => reject(new Error("aborted"))
					init.signal.addEventListener("abort", () => {
						abortObserved = true
						reject(Object.assign(new Error("aborted"), { name: "AbortError" }))
					}, { once: true })
				})
			}
			const headers = new Headers({
				"content-type": "application/json",
				"x-safe-header": "kept",
				"connection": "keep-alive",
				"keep-alive": "timeout=999, max=42",
				"transfer-encoding": "chunked",
				"proxy-authenticate": "Basic",
				"proxy-authorization": "Basic abc",
				"te": "trailers",
				"trailers": "x-t",
				"upgrade": "websocket",
			})
			return new Response(JSON.stringify({ ok: true, method: init.method, hadBody: init.body !== undefined }), { status: 200, headers })
		},
	})
	const address = await host.listen()
	t.after(() => host.close())

	const s = await httpCall(address, "/__openpet/session", {
		method: "POST",
		body: { bridgeToken: "a".repeat(64), providerKeys: {}, localHttpConfig: { enabled: false, host: "127.0.0.1", port: 0 } },
	})
	assert.equal(s.status, 200)
	const auth = { authorization: "Bearer proxy-session-token-01234567890123456789" }

	const emptyPost = await httpCall(address, "/api/v1/jobs/j1/cancel", { method: "POST", headers: { ...auth, connection: "close" } })
	assert.equal(emptyPost.status, 200)
	assert.deepEqual(JSON.parse(emptyPost.body), { ok: true, method: "POST", hadBody: false })
	assert.equal(emptyPost.headers["x-safe-header"], "kept")
	for (const hopHeader of ["keep-alive", "proxy-authenticate", "proxy-authorization", "te", "trailers", "upgrade"]) {
		assert.equal(emptyPost.headers[hopHeader], undefined, `hop-by-hop header ${hopHeader} must be stripped`)
	}

	const emptyDelete = await httpCall(address, "/api/v1/items/1", { method: "DELETE", headers: { ...auth, "content-type": "application/json" } })
	assert.equal(emptyDelete.status, 200)
	assert.deepEqual(JSON.parse(emptyDelete.body), { ok: true, method: "DELETE", hadBody: false })

	const invalidJsonPost = await httpCall(address, "/api/v1/items/1", {
		method: "POST",
		headers: { ...auth, "content-type": "application/json" },
		rawBody: "{not-json",
	})
	assert.equal(invalidJsonPost.status, 400)

	// Abort upstream when client disconnects mid-request
	await new Promise((resolve) => {
		const req = http.request({
			host: address.host,
			port: address.port,
			path: "/api/v1/slow",
			method: "GET",
			headers: auth,
		})
		req.on("error", () => resolve())
		req.end()
		setTimeout(() => {
			req.destroy()
			resolve()
		}, 40)
	})
	for (let i = 0; i < 30 && !abortObserved; i += 1) await new Promise((r) => setTimeout(r, 10))
	assert.equal(abortObserved, true, "client disconnect must abort upstream fetch signal")
	resolveSlowFetch?.()
})

test("Wave 1C: detachDesktop immediately fails in-flight pending Shell requests", async (t) => {
	const { createBackendHost } = await import("../../services/backend/host.js")
	const root = fs.mkdtempSync(path.join(os.tmpdir(), "openpet-wave1c-detach-"))
	t.after(() => fs.rmSync(root, { recursive: true, force: true }))

	const bridgeServer = http.createServer(async (req, res) => {
		for await (const _chunk of req) {}
		res.writeHead(200, { "content-type": "application/json" })
		res.end(JSON.stringify({ ok: true }))
	})
	const bridgeAddr = await new Promise((resolve) => bridgeServer.listen(0, "127.0.0.1", () => resolve(bridgeServer.address())))
	t.after(() => new Promise((resolve) => bridgeServer.close(resolve)))

	const child = new EventEmitter()
	child.pid = 7002
	child.exitCode = null
	child.sent = []
	child.send = (envelope) => {
		child.sent.push(envelope)
		if (envelope.body.type === "init") {
			setImmediate(() => child.emit("message", {
				v: 1,
				id: "resident-ready",
				at: Date.now(),
				body: { type: "ready", port: 48_998, apiVersion: "v1", pid: child.pid, sessionToken: "resident-detach-token-0123456789012345", startupMs: 1 },
			}))
		} else if (envelope.body.type === "shutdown") {
			child.exitCode = 0
			setImmediate(() => child.emit("exit", 0, "SIGTERM"))
		}
	}
	child.kill = () => {
		child.exitCode = 0
		setImmediate(() => child.emit("exit", 0, "SIGTERM"))
	}

	const host = createBackendHost({
		port: 0,
		bridgePort: bridgeAddr.port,
		backendPort: 48_354,
		dataDir: root,
		residentBackend: true,
		sessionSecret: "detach-secret",
		fork: () => child,
	})
	const address = await host.listen()
	t.after(() => host.close())

	const attachRes = await httpCall(address, "/__openpet/session", {
		method: "POST",
		headers: { authorization: "Bearer detach-secret" },
		body: { bridgeToken: "e".repeat(64), providerKeys: {}, localHttpConfig: { enabled: false, host: "127.0.0.1", port: 0 } },
	})
	assert.equal(attachRes.status, 200)
	const attachedBody = JSON.parse(attachRes.body)
	const desktopSessionToken = attachedBody.data.sessionToken
	assert.ok(desktopSessionToken)

	child.emit("message", {
		v: 1,
		id: "long-creator-req",
		at: Date.now(),
		body: { type: "creator.request", operation: "generate-character", payload: {} },
	})
	await new Promise((resolve) => setTimeout(resolve, 30))

	const endRes = await httpCall(address, "/__openpet/session/end", {
		method: "POST",
		headers: { authorization: `Bearer ${desktopSessionToken}` },
	})
	assert.equal(endRes.status, 202)

	for (let i = 0; i < 30 && !child.sent.some((m) => m.id === "long-creator-req"); i += 1) {
		await new Promise((resolve) => setTimeout(resolve, 10))
	}
	const errReply = child.sent.find((m) => m.id === "long-creator-req")
	assert.ok(errReply, "pending Shell request must fail immediately when desktop detaches")
	assert.equal(errReply.body.type, "bridge.error")
	assert.equal(errReply.body.code, "BACKEND_UNAVAILABLE")
})

test("Wave 1C: connectRemoteBackend sends Bearer sessionSecret on POST /__openpet/session when provided", async () => {
	const ssh = new EventEmitter()
	ssh.pid = 5123
	ssh.kill = (signal) => {
		if (signal === "SIGTERM" || signal === "SIGKILL") setImmediate(() => ssh.emit("exit", 0, signal))
	}
	const requests = []
	const transport = await connectRemoteBackend({
		sshAlias: "gz-cvm",
		sessionSecret: "resident-session-secret",
		spawnImpl: () => ssh,
		fetchImpl: async (url, options = {}) => {
			requests.push({ url, options })
			if (url.endsWith("/__openpet/health")) return { ok: true, status: 200, text: async () => JSON.stringify({ ok: true }) }
			if (url.endsWith("/__openpet/session")) return { ok: true, status: 200, text: async () => JSON.stringify({ ok: true, data: { sessionToken: "tok", apiVersion: "v1" } }) }
			return { ok: true, status: 200, text: async () => JSON.stringify({ ok: true }) }
		},
	})
	try {
		const sessionReq = requests.find(({ url }) => url.endsWith("/__openpet/session"))
		assert.equal(sessionReq.options.headers.authorization, "Bearer resident-session-secret")
	} finally {
		await transport.close()
	}
})
