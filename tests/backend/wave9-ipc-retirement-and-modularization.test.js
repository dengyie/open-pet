"use strict"

const test = require("node:test")
const assert = require("node:assert/strict")
const fs = require("node:fs")
const os = require("node:os")
const path = require("node:path")
const { pathToFileURL } = require("node:url")

const ROOT = path.resolve(__dirname, "../..")

const RETIRED_WAVE9_CHANNELS = Object.freeze([
	"settings:import-cursor",
	"settings:preview-scale",
	"image-generation:get-config",
	"image-generation:save-config",
	"image-generation:save-api-key",
	"image-generation:clear-api-key",
	"image-generation:check-health",
	"image-generation:discover-models",
	"plugins:list",
	"plugins:set-enabled",
	"plugins:set-native-execution-approved",
	"plugins:save-config",
	"plugins:im-gateway:get-secret-state",
	"plugins:im-gateway:save-telegram-token",
	"plugins:im-gateway:clear-telegram-token",
	"plugins:run-creator-studio-default-flow",
	"plugins:run-command",
	"plugins:run-setup",
	"plugins:start-service",
	"plugins:stop-service",
	"plugins:check-service-health",
	"plugins:save-service-health-policy",
	"plugins:inspect-github-repository",
	"plugins:clear-selection",
	"plugins:install",
	"plugins:update",
	"plugins:uninstall",
	"plugins:get-logs",
	"plugins:export-logs",
	"plugins:clear-logs",
	"plugins:clear-storage",
])

function countLines(relativePath) {
	return fs.readFileSync(path.join(ROOT, relativePath), "utf8").split(/\r?\n/).length
}

test("wave9 retired 31 zero-caller cutover IPCs from IPC contract, preload, and main registration", () => {
	const { IPC } = require(path.join(ROOT, "apps/desktop/src/shared/ipc-channels.js"))
	const ipcValues = new Set(Object.values(IPC))
	assert.ok(ipcValues.size <= 59, `unexpected IPC channel growth: ${ipcValues.size}`)
	for (const channel of RETIRED_WAVE9_CHANNELS) {
		assert.equal(ipcValues.has(channel), false, `retired channel still present in IPC: ${channel}`)
	}

	const preloadSource = fs.readFileSync(path.join(ROOT, "apps/desktop/control-center-preload.js"), "utf8")
	for (const channel of RETIRED_WAVE9_CHANNELS) {
		assert.equal(preloadSource.includes(channel), false, `retired channel referenced in preload: ${channel}`)
	}
	for (const legacyBridgeMethod of [
		"importCursor",
		"previewScale",
		"getImageGenerationConfig",
		"saveImageGenerationConfig",
		"saveImageGenerationApiKey",
		"clearImageGenerationApiKey",
		"checkImageGenerationHealth",
		"discoverImageGenerationModels",
	]) {
		assert.equal(preloadSource.includes(legacyBridgeMethod), false, `retired bridge method left in preload: ${legacyBridgeMethod}`)
	}

	const { registerIpcHandlers } = require(path.join(ROOT, "apps/desktop/src/ipc/index.js"))
	const registered = new Set()
	const noop = () => {}
	registerIpcHandlers({
		ipcMainService: {
			handle: (channel) => registered.add(channel),
			on: (channel) => registered.add(channel),
		},
		settingsService: { get: () => ({}), save: () => ({}), set: () => ({}) },
		petService: { getAnimations: () => ({}), getBounds: () => ({}), getMovementState: () => ({}), setViewport: noop, setPosition: noop, setMousePassthrough: noop, requestFocusForCursor: noop, recordAppLog: noop, notifyDragEnded: noop, moveBy: noop, playAction: noop, showContextMenu: noop },
		petWindow: {},
		petPackService: { inspectDirectory: async () => ({ canceled: true }) },
		petChatWindowService: { getState: () => ({}), open: noop, hide: noop, setAlwaysOnTop: noop, openSettings: noop, sendMessage: noop, cancelMessage: noop },
		actionService: { inspectFramesDirectory: async () => ({ canceled: true }) },
		companionService: { getDiagnostics: () => ({}), requestAudioLease: () => ({}), releaseAudioLease: () => ({}), heartbeatAudioLease: () => ({}) },
		hatchPetAgentService: { checkCapability: async () => ({ ok: true }), getRunStatus: () => ({}) },
		dialogService: { showOpenDialog: async () => ({ canceled: true, filePaths: [] }) },
		pluginService: { saveImGatewayQqCredentials: noop, clearImGatewayQqCredentials: noop, saveImGatewayWecomCredentials: noop, clearImGatewayWecomCredentials: noop, openDashboard: async () => ({ ok: true }) },
		pluginInstallService: { inspectPluginPackage: async () => ({ canceled: true }) },
		onQuitRequested: noop,
		onOpenSettingsRequested: noop,
	})
	for (const channel of RETIRED_WAVE9_CHANNELS) {
		assert.equal(registered.has(channel), false, `retired handler still registered in ipcMain: ${channel}`)
	}
})

test("backend plugin commitUpdate stops active runtimes before updating and package drops @electron/notarize", async (t) => {
	const pkg = JSON.parse(fs.readFileSync(path.join(ROOT, "package.json"), "utf8"))
	assert.equal(Object.hasOwn(pkg.dependencies ?? {}, "@electron/notarize"), false)
	assert.equal(Object.hasOwn(pkg.devDependencies ?? {}, "@electron/notarize"), false)

	const { createPluginService } = await import(pathToFileURL(path.join(ROOT, "services/backend/domains/plugins/index.js")).href)
	const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), "openpet-wave9-update-stop-"))
	t.after(() => fs.rmSync(tmpRoot, { recursive: true, force: true }))

	const pluginDir = path.join(tmpRoot, "plugins", "demo-plugin")
	fs.mkdirSync(pluginDir, { recursive: true })
	fs.writeFileSync(path.join(pluginDir, "plugin.json"), JSON.stringify({
		id: "demo-plugin",
		name: "Demo Plugin",
		version: "1.0.0",
		permissions: [],
		commands: [],
	}))

	for (const activeStatus of ["starting", "running", "stopping", "stopped"]) {
		const order = []
		const service = createPluginService({
			root: tmpRoot,
			userDataDir: tmpRoot,
			lifecycle: {
				status: () => ({ status: activeStatus, pid: activeStatus === "stopped" ? 0 : 1234 }),
				stop: async (pluginId) => {
					order.push(["stop", pluginId])
					return { ok: true }
				},
				stopAll: async () => ({ ok: true }),
			},
			installer: {
				getPendingSelectionPluginId: () => "demo-plugin",
				updatePlugin: (selectionId) => {
					order.push(["update", selectionId])
					return { ok: true, pluginId: "demo-plugin" }
				},
			},
		})
		await service.commitUpdate(`sel-${activeStatus}`)
		if (activeStatus === "stopped") {
			assert.deepEqual(order, [["update", `sel-${activeStatus}`]])
		} else {
			assert.deepEqual(order, [["stop", "demo-plugin"], ["update", `sel-${activeStatus}`]])
		}
	}
})

test("wave9 modularized core service monoliths stay under strict LOC budgets and preserve exports", () => {
	const budgets = [
		["apps/desktop/src/services/plugin-service.js", 1000, "apps/desktop/src/services/plugin-service", ["createPluginService", "readLocalPluginManifests"]],
		["apps/desktop/src/services/hatch-pet-agent-service.js", 750, "apps/desktop/src/services/hatch-pet-agent", ["createHatchPetAgentService", "__testInternals", "HATCH_PET_CAPABILITY_TOOL_NAME"]],
		["apps/desktop/src/services/creator-workflow-service.js", 750, "apps/desktop/src/services/creator-workflow", ["createCreatorWorkflowService", "__testInternals", "createFullPetTask", "readCreatorWorkflowDiagnostics"]],
		["examples/plugins/creator-studio/service/studio-public-views.js", 800, "examples/plugins/creator-studio/service/public-views", ["createPublicRun", "createActionReview", "createFullPetReview", "readActionFrameQa"]],
	]
	for (const [entryFile, maxLines, helperDir, expectedExports] of budgets) {
		const loc = countLines(entryFile)
		assert.ok(loc < maxLines, `${entryFile} exceeded LOC budget: ${loc} >= ${maxLines}`)
		const helperFiles = fs.readdirSync(path.join(ROOT, helperDir)).filter((name) => name.endsWith(".js"))
		assert.ok(helperFiles.length >= 3, `${helperDir} expected extracted submodules`)
		const mod = require(path.join(ROOT, entryFile))
		for (const exportName of expectedExports) {
			assert.notEqual(mod[exportName], undefined, `${entryFile} missing export ${exportName}`)
		}
	}
})
