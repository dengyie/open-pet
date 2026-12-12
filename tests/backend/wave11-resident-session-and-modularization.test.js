"use strict"

const test = require("node:test")
const assert = require("node:assert/strict")
const fs = require("node:fs")
const http = require("node:http")
const path = require("node:path")

const ROOT = path.resolve(__dirname, "../..")

function countLines(relativePath) {
	return fs.readFileSync(path.join(ROOT, relativePath), "utf8").split(/\r?\n/).length
}

function stripComments(source) {
	let out = ""
	let i = 0
	const len = source.length
	while (i < len) {
		const ch = source[i]
		const next = source[i + 1]
		if (ch === "'" || ch === "\"" || ch === "`") {
			const quote = ch
			out += ch
			i += 1
			while (i < len) {
				const cur = source[i]
				out += cur
				if (cur === "\\" && i + 1 < len) {
					out += source[i + 1]
					i += 2
					continue
				}
				i += 1
				if (cur === quote) break
			}
			continue
		}
		if (ch === "/" && next === "/") {
			i += 2
			while (i < len && source[i] !== "\n") i += 1
			continue
		}
		if (ch === "/" && next === "*") {
			i += 2
			while (i < len && !(source[i] === "*" && source[i + 1] === "/")) {
				if (source[i] === "\n") out += "\n"
				i += 1
			}
			i += 2
			continue
		}
		out += ch
		i += 1
	}
	return out
}

function extractModuleSpecifiers(filePath) {
	const source = stripComments(fs.readFileSync(filePath, "utf8"))
	const patterns = [
		/\brequire(?:\.resolve)?\s*\(\s*(['"`])([^'"`]+)\1\s*\)/g,
		/\bcreateRequire\s*\([^)]*\)\s*\(\s*(['"`])([^'"`]+)\1\s*\)/g,
		/(?:^|[;\n])\s*(?:import|export)\s+(?:type\s+)?(?:[\w*{}\s,$]+?\s+from\s+)?(['"`])([^'"`]+)\1/g,
		/\bimport\s*\(\s*(['"`])([^'"`]+)\1\s*\)/g,
	]
	const specifiers = new Set()
	for (const pattern of patterns) {
		pattern.lastIndex = 0
		let match
		while ((match = pattern.exec(source)) !== null) {
			specifiers.add(match[2].replace(/\\/g, "/"))
		}
	}
	return [...specifiers].sort()
}

function resolveRelativeModule(fromFile, specifier) {
	if (!specifier.startsWith("./") && !specifier.startsWith("../")) return null
	const basePath = path.resolve(path.dirname(fromFile), specifier)
	const candidates = [
		basePath,
		`${basePath}.js`,
		`${basePath}.cjs`,
		`${basePath}.mjs`,
		`${basePath}.ts`,
		`${basePath}.tsx`,
		path.join(basePath, "index.js"),
		path.join(basePath, "index.cjs"),
		path.join(basePath, "index.mjs"),
		path.join(basePath, "index.ts"),
		path.join(basePath, "index.tsx"),
	]
	for (const candidate of candidates) {
		if (fs.existsSync(candidate) && fs.statSync(candidate).isFile()) {
			return path.relative(ROOT, candidate).replace(/\\/g, "/")
		}
	}
	return null
}

function assertAcyclicDir(helperDir, parentEntry) {
	const dirAbs = path.join(ROOT, helperDir)
	const files = fs.readdirSync(dirAbs)
		.filter((name) => /\.(js|cjs|mjs|ts|tsx)$/.test(name))
		.sort()
	assert.ok(files.length >= 1, `${helperDir} must contain extracted helper modules`)

	const graph = new Map()
	for (const name of files) {
		const absFile = path.join(dirAbs, name)
		const relFile = path.relative(ROOT, absFile).replace(/\\/g, "/")
		const deps = []
		for (const spec of extractModuleSpecifiers(absFile)) {
			const resolved = resolveRelativeModule(absFile, spec)
			if (!resolved) continue
			assert.notEqual(
				resolved,
				parentEntry,
				`${relFile} must not import parent entrypoint ${parentEntry} (specifier: ${spec})`,
			)
			deps.push(resolved)
		}
		graph.set(relFile, deps)
	}

	const state = new Map()
	function visit(node, stack) {
		const current = state.get(node)
		if (current === 1) {
			assert.fail(`import cycle detected in ${helperDir}: ${[...stack, node].join(" -> ")}`)
		}
		if (current === 2) return
		state.set(node, 1)
		for (const dep of graph.get(node) || []) {
			if (graph.has(dep)) visit(dep, [...stack, node])
		}
		state.set(node, 2)
	}
	for (const node of graph.keys()) {
		if (!state.has(node)) visit(node, [])
	}
}

test("wave11 modularized entrypoints stay under LOC caps with acyclic helper imports", () => {
	const caps = [
		["apps/control-center/src/panes/CreatorPane.tsx", 550, "apps/control-center/src/panes/creator"],
		["services/backend/host.js", 650, "services/backend/host"],
		["services/backend/index.js", 650, "services/backend/bootstrap"],
		["apps/desktop/src/services/pet-pack-service.js", 650, "apps/desktop/src/services/pet-pack"],
	]

	for (const [entryFile, maxLines, helperDir] of caps) {
		const loc = countLines(entryFile)
		assert.ok(loc <= maxLines, `${entryFile} exceeded LOC cap: ${loc} > ${maxLines}`)
		assertAcyclicDir(helperDir, entryFile)
	}
})

test("wave11 pins IPC channel count at 56 and removes legacy service log channels", () => {
	const { IPC } = require(path.join(ROOT, "apps/desktop/src/shared/ipc-channels.js"))
	const ipcValues = Object.values(IPC)
	const ipcSet = new Set(ipcValues)
	assert.equal(ipcValues.length, 56, `expected 56 IPC channels, got ${ipcValues.length}`)
	assert.equal(ipcSet.size, 56, `expected 56 unique IPC channels, got ${ipcSet.size}`)

	const retiredChannels = ["service:get-logs", "service:export-logs", "service:clear-logs"]
	const preloadSource = fs.readFileSync(path.join(ROOT, "apps/desktop/control-center-preload.js"), "utf8")
	const serviceIpcSource = fs.readFileSync(path.join(ROOT, "apps/desktop/src/ipc/register-service-ipc.js"), "utf8")

	for (const channel of retiredChannels) {
		assert.equal(ipcSet.has(channel), false, `retired channel still present in IPC: ${channel}`)
		assert.equal(preloadSource.includes(channel), false, `retired channel referenced in control-center-preload.js: ${channel}`)
		assert.equal(serviceIpcSource.includes(channel), false, `retired channel referenced in register-service-ipc.js: ${channel}`)
	}

	const { registerServiceIpc } = require(path.join(ROOT, "apps/desktop/src/ipc/register-service-ipc.js"))
	const registered = new Set()
	registerServiceIpc({
		ipcMainService: { handle: (channel) => registered.add(channel) },
		petService: { getSettings: () => ({ localHttp: {} }), saveSettings: () => ({ localHttp: {} }) },
		localHttpService: { getStatus: () => ({}) },
		normalizeLocalHttpConfig: (_prev, next) => ({ ...(next || {}) }),
		createLocalHttpToken: () => "token",
		createServiceStatusView: (config, runtime) => ({ config, runtime }),
	})
	for (const channel of retiredChannels) {
		assert.equal(registered.has(channel), false, `retired channel still registered by registerServiceIpc: ${channel}`)
	}
})

test("wave11 remote-shell-bridge disables server.requestTimeout on listen()", async (t) => {
	const { createRemoteShellBridge } = require(path.join(ROOT, "apps/desktop/src/sidecar/remote-shell-bridge.js"))
	const origListen = http.Server.prototype.listen
	let capturedServer = null
	http.Server.prototype.listen = function (...args) {
		capturedServer = this
		return origListen.apply(this, args)
	}
	t.after(() => {
		http.Server.prototype.listen = origListen
	})

	const bridge = createRemoteShellBridge({
		token: "a".repeat(64),
		handler: async () => ({ ok: true }),
	})
	const address = await bridge.listen()
	t.after(() => bridge.close())

	assert.ok(address.port > 0, "remote-shell-bridge must bind to an ephemeral TCP port")
	assert.ok(capturedServer, "remote-shell-bridge must create and listen on a real http.Server")
	assert.equal(capturedServer.requestTimeout, 0)
})

test("wave11 runtime-coordinator uses CREATOR_EXECUTION_TIMEOUT_MS (43_560_000) for long-running creator.request operations", async () => {
	const coordinatorPath = path.join(ROOT, "apps/desktop/src/sidecar/runtime-coordinator.js")
	const source = fs.readFileSync(coordinatorPath, "utf8")
	assert.match(source, /const\s+CREATOR_EXECUTION_TIMEOUT_MS\s*=\s*43_560_000/)

	const { createSidecarRuntimeCoordinator } = require(coordinatorPath)
	const originalSetTimeout = globalThis.setTimeout
	const scheduled = []
	let onRemoteMessage = null
	let handlerSend = null

	const coordinator = createSidecarRuntimeCoordinator({
		getRemoteBackend: () => ({ sshAlias: "remote-box", hostPort: 48_330 }),
		connectRemoteBackend: async (options) => {
			onRemoteMessage = options.onMessage
			return {
				child: { pid: 901, send() {}, kill() {} },
				baseUrl: "http://127.0.0.1:48330/api/v1",
				sessionToken: "active-session-token",
				close: async () => {},
			}
		},
		createMessageHandler: (options) => {
			handlerSend = options.send
			return { handle: async () => true }
		},
	})
	await coordinator.start()
	try {
		globalThis.setTimeout = (fn, delay, ...args) => {
			scheduled.push({ fn, delay })
			return originalSetTimeout(fn, delay, ...args)
		}
		const replyPromise = onRemoteMessage({
			v: 1,
			id: "wave11-creator-long",
			at: Date.now(),
			body: { type: "creator.request", operation: "generate-character", payload: {} },
		})
		assert.equal(scheduled.at(-1)?.delay, 43_560_000)
		const reply = {
			v: 1,
			id: "wave11-creator-long",
			at: Date.now(),
			body: { type: "creator.result", operation: "generate-character", ok: true, result: { ok: true } },
		}
		handlerSend(reply)
		assert.deepEqual(await replyPromise, reply)
	} finally {
		globalThis.setTimeout = originalSetTimeout
		await coordinator.stop()
	}
})

test("wave11 log-safety sanitizeLogText preserves closing quote around redacted local file URLs", () => {
	const { sanitizeLogText } = require(path.join(ROOT, "packages/shared/runtime/log-safety.cjs"))
	assert.equal(
		sanitizeLogText('url("file:///Users/example/cat.png")'),
		'url("[redacted-local-url]")',
	)
})
