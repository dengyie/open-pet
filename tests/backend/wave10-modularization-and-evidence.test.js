"use strict"

const test = require("node:test")
const assert = require("node:assert/strict")
const fs = require("node:fs")
const os = require("node:os")
const path = require("node:path")
const { pathToFileURL } = require("node:url")

const ROOT = path.resolve(__dirname, "../..")

function countLines(relativePath) {
	return fs.readFileSync(path.join(ROOT, relativePath), "utf8").split(/\r?\n/).length
}

test("wave10 modularized monoliths stay under strict LOC budgets and preserve acyclic exports", async () => {
	const budgets = [
		["apps/desktop/src/windows/pet-bubble-chat-window.js", 750, "apps/desktop/src/windows/pet-bubble-chat", /\.\.\/pet-bubble-chat-window/, ["createPetBubbleChatWindowManager"]],
		["apps/control-center/src/hooks/useAiPane.ts", 650, "apps/control-center/src/hooks/ai", /\.\.\/useAiPane/, null],
		["services/backend/domains/ai/talk.js", 950, "services/backend/domains/ai/talk", /\.\.\/talk(?:\.js)?/, ["createAiTalkService", "FALLBACK_PERSONA", "compilePersonaPrompt", "compileSystemPrompt", "mergePersona"]],
		["services/backend/domains/ai/provider.js", 850, "services/backend/domains/ai/provider", /\.\.\/provider(?:\.js)?/, ["createAiService", "DEFAULT_AI_CONFIG", "parseChatResult", "parseNamedToolCall", "getBehaviorToolDefinition"]],
	]

	for (const [entryFile, maxLines, helperDir, forbiddenParentImportRe, expectedExports] of budgets) {
		const loc = countLines(entryFile)
		assert.ok(loc <= maxLines, `${entryFile} exceeded Wave 10 LOC budget: ${loc} > ${maxLines}`)

		const helperEntries = fs.readdirSync(path.join(ROOT, helperDir)).filter((name) => /\.(js|ts)$/.test(name))
		assert.ok(helperEntries.length >= 4, `${helperDir} expected extracted submodules, got ${helperEntries.length}`)

		for (const fileName of helperEntries) {
			const content = fs.readFileSync(path.join(ROOT, helperDir, fileName), "utf8")
			assert.doesNotMatch(content, forbiddenParentImportRe, `${helperDir}/${fileName} must not import parent module`)
		}

		if (expectedExports) {
			const mod = entryFile.startsWith("services/")
				? await import(pathToFileURL(path.join(ROOT, entryFile)).href)
				: require(path.join(ROOT, entryFile))
			for (const exportName of expectedExports) {
				assert.notEqual(mod[exportName], undefined, `${entryFile} missing export ${exportName}`)
			}
		}
	}

	const bubbleChatHelpers = fs.readdirSync(path.join(ROOT, "apps/desktop/src/windows/pet-bubble-chat")).filter((name) => name.endsWith(".js") && name !== "renderer.js")
	for (const fileName of bubbleChatHelpers) {
		const content = fs.readFileSync(path.join(ROOT, "apps/desktop/src/windows/pet-bubble-chat", fileName), "utf8")
		assert.doesNotMatch(content, /require\(['"]electron['"]\)/, `pet-bubble-chat/${fileName} must stay free of electron imports`)
	}
})

test("wave10 packaged evidence orchestrators isolate OPENPET_USER_DATA_DIR and clean up auto-created profiles", async (t) => {
	const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), "openpet-wave10-iso-"))
	t.after(() => fs.rmSync(tmpRoot, { recursive: true, force: true }))

	const fakeApp = path.join(tmpRoot, "OpenPet.exe")
	const fakePluginSource = path.join(tmpRoot, "plugin-fixture")
	fs.writeFileSync(fakeApp, "stub")
	fs.mkdirSync(fakePluginSource, { recursive: true })

	const runnerSpecs = [
		{
			scriptPath: "scripts/run-packaged-plugin-cleanup-evidence.js",
			outputFile: "packaged-plugin-cleanup-runtime.json",
			buildExtraArgs: (dir) => ({ archiveDir: dir, pluginSource: fakePluginSource, pluginId: "openpet.cleanup-evidence-fixture", hostApp: "OpenPet.exe", now: () => new Date("2026-12-08T10:00:00Z") }),
		},
		{
			scriptPath: "scripts/run-packaged-creator-studio-evidence.js",
			outputFile: "packaged-creator-studio-runtime.json",
			buildExtraArgs: (dir) => ({ archiveDir: dir, backend: "fixture" }),
		},
		{
			scriptPath: "scripts/run-packaged-creator-studio-ui-e2e.js",
			outputFile: "packaged-creator-studio-ui-e2e.json",
			buildExtraArgs: (dir) => ({ archiveDir: dir, backend: "fixture" }),
		},
		{
			scriptPath: "scripts/run-packaged-create-ui-smoke.js",
			outputFile: "packaged-create-ui-smoke.json",
			buildExtraArgs: (dir) => ({ archiveDir: dir }),
		},
	]

	for (const spec of runnerSpecs) {
		const mod = require(path.join(ROOT, spec.scriptPath))
		assert.equal(typeof mod.defaultOrchestratePackagedApp, "function", `${spec.scriptPath} must export defaultOrchestratePackagedApp`)

		const autoDir = path.join(tmpRoot, `${path.basename(spec.scriptPath)}-auto`)
		fs.mkdirSync(autoDir, { recursive: true })
		let capturedAutoEnv = null
		await mod.defaultOrchestratePackagedApp({
			appPath: fakeApp,
			...spec.buildExtraArgs(autoDir),
			env: {},
			spawnImpl: (_exe, _args, opts) => {
				capturedAutoEnv = opts.env
				fs.writeFileSync(path.join(autoDir, spec.outputFile), JSON.stringify({ ok: true }))
				return { pid: 99999, kill: () => {} }
			},
		})
		assert.ok(capturedAutoEnv?.OPENPET_USER_DATA_DIR, `${spec.scriptPath} must populate OPENPET_USER_DATA_DIR when unset`)
		assert.equal(fs.existsSync(capturedAutoEnv.OPENPET_USER_DATA_DIR), false, `${spec.scriptPath} must remove auto-created OPENPET_USER_DATA_DIR on exit`)
		assert.equal(fs.readdirSync(autoDir).some((entry) => entry.startsWith("user-data-")), false, `${spec.scriptPath} must not leave user-data-* in archiveDir`)

		const callerOwnedProfile = path.join(tmpRoot, `${path.basename(spec.scriptPath)}-explicit-profile`)
		fs.mkdirSync(callerOwnedProfile, { recursive: true })
		const explicitDir = path.join(tmpRoot, `${path.basename(spec.scriptPath)}-explicit`)
		fs.mkdirSync(explicitDir, { recursive: true })
		let capturedExplicitEnv = null
		await mod.defaultOrchestratePackagedApp({
			appPath: fakeApp,
			...spec.buildExtraArgs(explicitDir),
			env: { OPENPET_USER_DATA_DIR: callerOwnedProfile },
			spawnImpl: (_exe, _args, opts) => {
				capturedExplicitEnv = opts.env
				fs.writeFileSync(path.join(explicitDir, spec.outputFile), JSON.stringify({ ok: true }))
				return { pid: 99998, kill: () => {} }
			},
		})
		assert.equal(capturedExplicitEnv?.OPENPET_USER_DATA_DIR, path.resolve(callerOwnedProfile))
		assert.equal(fs.existsSync(callerOwnedProfile), true, `${spec.scriptPath} must preserve caller-supplied OPENPET_USER_DATA_DIR`)
	}
})

test("wave10 packaged runners approve native execution and support Creator HTTP state + job polling", async (t) => {
	const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), "openpet-wave10-runners-"))
	t.after(() => fs.rmSync(tmpRoot, { recursive: true, force: true }))

	const { runPackagedPluginCleanupEvidence } = require(path.join(ROOT, "apps/desktop/src/services/packaged-plugin-cleanup-evidence-runner.js"))
	const cleanupCalls = []
	const cleanupArtifact = await runPackagedPluginCleanupEvidence({
		app: { getAppPath: () => "OpenPet.exe", quit: () => {} },
		pluginInstallService: {
			inspectPluginPackage: async () => ({ selectionId: "sel-1" }),
			installPlugin: () => ({ pluginId: "openpet.cleanup-evidence-fixture" }),
		},
		pluginService: {
			setEnabled: (id, enabled) => cleanupCalls.push(["setEnabled", id, enabled]),
			setNativeExecutionApproved: (id, approved) => cleanupCalls.push(["setNativeExecutionApproved", id, approved]),
			runSetup: async () => ({ ok: true }),
			runCommand: async () => ({ ok: true }),
			startService: () => ({ ok: true }),
			stopService: () => ({ ok: true }),
			getLogs: () => [
				{ pluginId: "openpet.cleanup-evidence-fixture", commandId: "setup:prepare", message: "Plugin disabled" },
				{ pluginId: "openpet.cleanup-evidence-fixture", commandId: "setup:prepare", message: "Setup stopped" },
				{ pluginId: "openpet.cleanup-evidence-fixture", commandId: "announce", message: "Command stop requested" },
				{ pluginId: "openpet.cleanup-evidence-fixture", commandId: "announce", message: "Command stopped" },
				{ pluginId: "openpet.cleanup-evidence-fixture", commandId: "service:companion", message: "Service stopped" },
			],
		},
		env: {
			OPENPET_PACKAGED_PLUGIN_CLEANUP_EVIDENCE: "1",
			OPENPET_PACKAGED_PLUGIN_CLEANUP_OUTPUT: path.join(tmpRoot, "cleanup.json"),
			OPENPET_PACKAGED_PLUGIN_CLEANUP_PLUGIN_SOURCE: path.join(tmpRoot, "fixture"),
			OPENPET_PACKAGED_PLUGIN_CLEANUP_QUIT_DELAY_MS: "0",
		},
	})
	assert.equal(cleanupArtifact.setup.exitConfirmed, true)
	assert.deepEqual(cleanupCalls.slice(0, 2), [
		["setEnabled", "openpet.cleanup-evidence-fixture", true],
		["setNativeExecutionApproved", "openpet.cleanup-evidence-fixture", true],
	])

	const { runPackagedCreatorStudioEvidence } = require(path.join(ROOT, "apps/desktop/src/services/packaged-creator-studio-evidence-runner.js"))
	const studioCalls = []
	const studioArtifact = await runPackagedCreatorStudioEvidence({
		app: { getAppPath: () => "OpenPet.exe", quit: () => {} },
		pluginService: {
			listPlugins: () => [{
				id: "openpet.creator-studio",
				enabled: false,
				nativeExecutionApproved: false,
				entries: {
					dashboards: [{ id: "main", title: "Creator Studio", url: "http://127.0.0.1:8794" }],
					services: [{ id: "studio", title: "Creator Studio Service", runtime: { status: "stopped" } }],
				},
			}],
			setEnabled: (id, enabled) => studioCalls.push(["setEnabled", id, enabled]),
			setNativeExecutionApproved: (id, approved) => studioCalls.push(["setNativeExecutionApproved", id, approved]),
			startService: (id, sid) => {
				studioCalls.push(["startService", id, sid])
				return { ok: true, runtime: { status: "running" } }
			},
			checkServiceHealth: async () => ({ ok: true, runtime: { status: "running", health: { status: "healthy" } } }),
			runCommand: async () => ({ ok: true, result: { ok: true, run: { runId: "r-1", status: "draft", taskStatus: "ready_for_confirmation", generationTask: { mode: "single-action" } } } }),
			stopService: () => ({ ok: true, runtime: { status: "stopped" } }),
		},
		env: {
			OPENPET_PACKAGED_CREATOR_STUDIO_EVIDENCE: "1",
			OPENPET_PACKAGED_CREATOR_STUDIO_OUTPUT: path.join(tmpRoot, "creator-studio.json"),
			OPENPET_PACKAGED_CREATOR_STUDIO_QUIT_DELAY_MS: "0",
		},
	})
	assert.equal(studioArtifact.command.ok, true)
	assert.deepEqual(studioCalls.slice(0, 3), [
		["setEnabled", "openpet.creator-studio", true],
		["setNativeExecutionApproved", "openpet.creator-studio", true],
		["startService", "openpet.creator-studio", "studio"],
	])

	const createUiSrc = fs.readFileSync(path.join(ROOT, "apps/desktop/src/services/packaged-create-ui-smoke-runner.js"), "utf8")
	assert.match(createUiSrc, /\/creator\/state/)
	assert.match(createUiSrc, /Allow native process execution for Creator Studio/)
	assert.match(createUiSrc, /backend\.sessionToken/)
	assert.match(createUiSrc, /payload\?\.data\s*\?\?\s*payload/)
	assert.doesNotMatch(createUiSrc, /replace\(\\\/\+\$\//)

	const { parseDashboardCompletionSnapshot } = require(path.join(ROOT, "apps/desktop/src/services/packaged-creator-studio-ui-e2e-runner.js"))
	assert.deepEqual(parseDashboardCompletionSnapshot({
		approvalStatusText: "Run approved.",
		snapshotText: "Phase: reviewBackend: fixtureTask: confirmed / Step: approved",
		importText: "Command ID: import-approved-actionPayload JSON: {\"runId\":\"run-1\"}",
	}), {
		status: "approved",
		taskStatus: "confirmed",
		importCommand: "import-approved-action",
	})

	const creatorUiSrc = fs.readFileSync(path.join(ROOT, "apps/desktop/src/services/packaged-creator-studio-ui-e2e-runner.js"), "utf8")
	assert.match(creatorUiSrc, /Allow native process execution for Creator Studio/)
	assert.match(creatorUiSrc, /details\.plugin-management-disclosure/)
	assert.match(creatorUiSrc, /\/jobs\//)
})

test("wave10 backend plugin domain overlays Shell service runtime, health, and stop state into list() and get()", async (t) => {
	const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), "openpet-wave10-overlay-"))
	t.after(() => fs.rmSync(tmpRoot, { recursive: true, force: true }))

	const pluginDir = path.join(tmpRoot, "plugins", "demo-service-plugin")
	fs.mkdirSync(pluginDir, { recursive: true })
	fs.writeFileSync(path.join(pluginDir, "plugin.json"), JSON.stringify({
		id: "demo.service.plugin",
		name: "Demo Service Plugin",
		version: "1.0.0",
		permissions: [],
		entries: {
			services: [
				{ id: "worker", title: "Demo Worker", command: "node ./worker.js", health: { type: "http", url: "http://127.0.0.1:18794/health" } },
			],
		},
	}))

	const { createPluginService } = await import(pathToFileURL(path.join(ROOT, "services/backend/domains/plugins/index.js")).href)
	const { createSettingsStore } = await import(pathToFileURL(path.join(ROOT, "services/backend/domains/settings.js")).href)
	const settings = createSettingsStore({ file: path.join(tmpRoot, "backend", "settings.json") })

	let prodMode = "start"
	const bridge = {
		request: async (msg) => {
			if (msg.operation === "service.start") {
				return {
					id: "req-1",
					body: { type: "plugin.production.result", requestId: "req-1", ok: true, result: { ok: true, runtime: { status: "running", pid: 4321, health: { status: "unknown" } } } },
				}
			}
			if (msg.operation === "service.health") {
				return {
					id: "req-2",
					body: { type: "plugin.production.result", requestId: "req-2", ok: true, result: { ok: true, health: { status: "healthy", url: "http://127.0.0.1:18794/health" }, runtime: { status: "running", pid: 4321, health: { status: "healthy" } } } },
				}
			}
			if (msg.operation === "service.stop" || prodMode === "stop") {
				return {
					id: "req-3",
					body: { type: "plugin.production.result", requestId: "req-3", ok: true, result: { ok: true, runtime: { status: "stopped", pid: 0, health: { status: "unknown" } } } },
				}
			}
			throw new Error(`unexpected op ${msg.operation}`)
		},
	}

	const service = createPluginService({ root: tmpRoot, userDataDir: tmpRoot, settings, bridge })
	service.setEnabled("demo.service.plugin", true)
	service.setNativeExecutionApproved("demo.service.plugin", true)

	await service.serviceStart("demo.service.plugin", "worker")
	let entry = service.list().find((item) => item.id === "demo.service.plugin")
	assert.equal(entry.entries.services[0].runtime.status, "running")
	assert.equal(service.get("demo.service.plugin").entries.services[0].runtime.pid, 4321)

	await service.serviceHealth("demo.service.plugin", "worker")
	entry = service.get("demo.service.plugin")
	assert.equal(entry.entries.services[0].runtime.health.status, "healthy")

	await service.serviceStop("demo.service.plugin", "worker")
	assert.equal(service.get("demo.service.plugin").entries.services[0].runtime.status, "stopped")

	await service.serviceStart("demo.service.plugin", "worker")
	assert.equal(service.get("demo.service.plugin").entries.services[0].runtime.status, "running")
	service.setEnabled("demo.service.plugin", false)
	assert.equal(service.get("demo.service.plugin").entries.services[0].runtime, undefined)
})

test("wave10 backend plugin commands work for enabled declaration/hybrid plugins without requiring JS main start()", async (t) => {
	const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), "openpet-wave10-hybrid-cmd-"))
	t.after(() => fs.rmSync(tmpRoot, { recursive: true, force: true }))

	const pluginDir = path.join(tmpRoot, "plugins", "hybrid-demo")
	fs.mkdirSync(pluginDir, { recursive: true })
	fs.writeFileSync(path.join(pluginDir, "plugin.json"), JSON.stringify({
		id: "hybrid.demo",
		name: "Hybrid Demo",
		version: "1.0.0",
		profile: "hybrid",
		permissions: ["pet:say"],
		entries: {
			commands: [{ id: "import-approved-action", title: "Import Approved Action", command: "node ./import.js" }],
			services: [{ id: "studio", title: "Studio", command: "node ./studio.js" }],
		},
	}))

	const { createPluginService } = await import(pathToFileURL(path.join(ROOT, "services/backend/domains/plugins/index.js")).href)
	const { createSettingsStore } = await import(pathToFileURL(path.join(ROOT, "services/backend/domains/settings.js")).href)
	const settings = createSettingsStore({ file: path.join(tmpRoot, "backend", "settings.json") })

	const dispatched = []
	const bridge = {
		command: async (payload) => {
			dispatched.push({ name: payload.name, args: payload.args })
			return { ok: true, result: { importedActionId: "roll" } }
		},
	}
	const service = createPluginService({ root: tmpRoot, userDataDir: tmpRoot, settings, bridge })

	await service.setNativeExecutionApproved("hybrid.demo", true)
	await assert.rejects(() => service.command("hybrid.demo", "import-approved-action", { runId: "r-1" }), (err) => err.code === "CONFLICT" && err.status === 409)

	await service.setEnabled("hybrid.demo", true)
	const res = await service.command("hybrid.demo", "import-approved-action", { runId: "r-1" })
	assert.equal(res.ok, true)
	assert.deepEqual(dispatched, [{ name: "import-approved-action", args: { runId: "r-1" } }])
})

test("wave10 backend plugins fall back to plugin.production.request command bridge when bridge.command is absent", async (t) => {
	const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), "openpet-wave10-prod-cmd-"))
	t.after(() => fs.rmSync(tmpRoot, { recursive: true, force: true }))

	const pluginDir = path.join(tmpRoot, "plugins", "hybrid-demo")
	fs.mkdirSync(pluginDir, { recursive: true })
	fs.writeFileSync(path.join(pluginDir, "plugin.json"), JSON.stringify({
		id: "hybrid.prod.demo",
		name: "Hybrid Prod Demo",
		version: "1.0.0",
		profile: "hybrid",
		permissions: ["pet:say"],
		entries: {
			commands: [{ id: "import-approved-action", title: "Import Approved Action", command: "node ./import.js" }],
		},
	}))

	const { createPluginService } = await import(pathToFileURL(path.join(ROOT, "services/backend/domains/plugins/index.js")).href)
	const { createSettingsStore } = await import(pathToFileURL(path.join(ROOT, "services/backend/domains/settings.js")).href)
	const settings = createSettingsStore({ file: path.join(tmpRoot, "backend", "settings.json") })

	const sentRequests = []
	const sidecarShellBridge = {
		request: async (message) => {
			sentRequests.push(message)
			return {
				id: "req-cmd-1",
				body: {
					type: "plugin.production.result",
					requestId: "req-cmd-1",
					ok: true,
					result: { ok: true, result: { importedActionId: "spin-wave10" } },
				},
			}
		},
	}

	const service = createPluginService({ root: tmpRoot, userDataDir: tmpRoot, settings, bridge: sidecarShellBridge })
	await service.setEnabled("hybrid.prod.demo", true)
	await service.setNativeExecutionApproved("hybrid.prod.demo", true)

	const res = await service.command("hybrid.prod.demo", "import-approved-action", { runId: "run-99" })
	assert.equal(res.ok, true)
	assert.equal(res.result.importedActionId, "spin-wave10")
	assert.deepEqual(sentRequests, [{
		type: "plugin.production.request",
		operation: "command",
		pluginId: "hybrid.prod.demo",
		command: "import-approved-action",
		args: { runId: "run-99" },
	}])
})

test("wave10 contracts and sidecar message handler accept plugin.production.request operation command", async () => {
	const contracts = require(path.join(ROOT, "packages/contracts/dist/index.js"))
	const { createMessageHandler } = require(path.join(ROOT, "apps/desktop/src/sidecar/message-handler.js"))

	assert.ok(contracts.PLUGIN_PRODUCTION_OPERATIONS.includes("command"))
	const validBody = {
		type: "plugin.production.request",
		operation: "command",
		pluginId: "openpet.creator-studio",
		command: "import-approved-action",
		args: { runId: "run-123" },
	}
	assert.equal(contracts.backendToShellSchema.safeParse(validBody).success, true)
	assert.equal(contracts.backendToShellSchema.safeParse({ ...validBody, args: undefined }).success, false)
	assert.equal(contracts.backendToShellSchema.safeParse({ ...validBody, serviceId: "studio" }).success, false)

	const replies = []
	let received = null
	const handler = createMessageHandler({
		send: (frame) => replies.push(frame),
		productionService: async (req) => {
			received = req
			return { ok: true, commandId: req.command }
		},
	})

	const accepted = await handler.handle({ v: 1, id: "msg-cmd-1", at: Date.now(), body: validBody })
	assert.equal(accepted, true)
	assert.deepEqual(received, validBody)
	assert.equal(replies.length, 1)
	assert.equal(replies[0].body.type, "plugin.production.result")
	assert.equal(replies[0].body.ok, true)
	assert.equal(replies[0].body.result.commandId, "import-approved-action")

	const invalidReplies = []
	const invalidHandler = createMessageHandler({ send: (frame) => invalidReplies.push(frame), productionService: async () => ({}) })
	const rejected = await invalidHandler.handle({ v: 1, id: "msg-cmd-bad", at: Date.now(), body: { ...validBody, args: ["not-object"] } })
	assert.equal(rejected, false)
	assert.equal(invalidReplies.length, 0)
})

test("wave10 copyDirectoryAsarSafe recursively copies legacy overlay assets without fs.cpSync", (t) => {
	const coreServicesSource = fs.readFileSync(path.join(ROOT, "apps/desktop/src/services/bootstrap/create-core-services.js"), "utf8")
	assert.doesNotMatch(coreServicesSource, /\bfs\.cpSync\s*\(/)

	const { copyDirectoryAsarSafe } = require(path.join(ROOT, "apps/desktop/src/services/bootstrap/create-core-services.js"))
	const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), "openpet-wave10-asar-copy-"))
	t.after(() => fs.rmSync(tmpRoot, { recursive: true, force: true }))

	const srcDir = path.join(tmpRoot, "src-cat")
	const dstDir = path.join(tmpRoot, "dst-cat")
	fs.mkdirSync(path.join(srcDir, "flames", "idle"), { recursive: true })
	fs.mkdirSync(path.join(srcDir, "sprites"), { recursive: true })
	fs.writeFileSync(path.join(srcDir, "animations.json"), JSON.stringify({ defaultAction: "idle", actions: [] }))
	fs.writeFileSync(path.join(srcDir, "flames", "idle", "01.png"), Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a]))
	fs.writeFileSync(path.join(srcDir, "sprites", "idle.png"), Buffer.from([1, 2, 3, 4]))

	const writeOrder = []
	const originalCpSync = fs.cpSync
	const originalWriteFileSync = fs.writeFileSync
	fs.cpSync = () => { throw new Error("fs.cpSync must not be called for ASAR copy") }
	fs.writeFileSync = (target, data) => {
		writeOrder.push(path.basename(target))
		return originalWriteFileSync(target, data)
	}
	try {
		copyDirectoryAsarSafe(srcDir, dstDir, { deferFileNames: ["animations.json"] })
	} finally {
		fs.cpSync = originalCpSync
		fs.writeFileSync = originalWriteFileSync
	}

	assert.equal(writeOrder[writeOrder.length - 1], "animations.json")
	assert.deepEqual(
		fs.readFileSync(path.join(dstDir, "flames", "idle", "01.png")),
		fs.readFileSync(path.join(srcDir, "flames", "idle", "01.png")),
	)
	assert.deepEqual(
		fs.readFileSync(path.join(dstDir, "sprites", "idle.png")),
		fs.readFileSync(path.join(srcDir, "sprites", "idle.png")),
	)
	assert.equal(
		fs.readFileSync(path.join(dstDir, "animations.json"), "utf8"),
		fs.readFileSync(path.join(srcDir, "animations.json"), "utf8"),
	)
})
