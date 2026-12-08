"use strict"

const test = require("node:test")
const assert = require("node:assert/strict")
const { EventEmitter } = require("node:events")
const { PassThrough } = require("node:stream")
const fs = require("node:fs")
const os = require("node:os")
const path = require("node:path")
const vm = require("node:vm")
const Module = require("node:module")

const { createSidecarRuntimeCoordinator } = require("../../apps/desktop/src/sidecar/runtime-coordinator")
const { launch, spawnSidecar } = require("../../apps/desktop/src/sidecar/spawn")
const { waitForSingleInstanceLock } = require("../../apps/desktop/src/services/single-instance")
const {
	cleanupOrphansAsync,
	createDefaultSidecarPidLedger,
	inspectProcessIdentityAsync,
} = require("../../apps/desktop/src/sidecar/orphan-cleanup")
const { createSettingsPersistenceQueue } = require("../../apps/desktop/src/services/settings-persistence-queue")
const { createSettingsSidecarBridge } = require("../../apps/desktop/src/services/settings-sidecar-bridge")
const { registerServiceIpc } = require("../../apps/desktop/src/ipc/register-service-ipc")
const { registerPetRuntimeIpc } = require("../../apps/desktop/src/ipc/register-pet-runtime-ipc")
const { createSystemCursorService } = require("../../apps/desktop/src/native/system-cursor-service")
const { createAppLogService } = require("../../apps/desktop/src/services/app-log-service")
const { createCompanionAudioLeaseService } = require("../../apps/desktop/src/services/companion-audio-lease-service")
const { IPC } = require("../../apps/desktop/src/shared/ipc-channels")

const loadWithElectronStub = (relativeModulePath, electronStub) => {
	const resolved = require.resolve(relativeModulePath)
	delete require.cache[resolved]
	const originalLoad = Module._load
	Module._load = function patchedLoad(request, parent, isMain) {
		if (request === "electron") return electronStub
		return originalLoad.call(this, request, parent, isMain)
	}
	try {
		return require(resolved)
	} finally {
		Module._load = originalLoad
	}
}

test("runtime-coordinator: successful start does not reject in-flight requestBackend RPCs and instantiates messageHandler before spawn", async () => {
	const sent = []
	const handled = []
	let inFlightRpc = null
	let spawnOptions = null
	const child = {
		pid: 4100,
		send(msg, cb) {
			sent.push(msg)
			cb?.()
		},
	}

	const coordinator = createSidecarRuntimeCoordinator({
		pidLedger: {
			sweep: async () => {},
			register: () => {
				// Immediate post-ready backend message during pidLedger.register must not be dropped.
				spawnOptions.onMessage({ v: 1, id: "early-1", at: Date.now(), body: { type: "notify", level: "info", message: "hi" } })
			},
			unregister: () => {},
		},
		spawnSidecar: async (options) => {
			spawnOptions = options
			return { child, pid: 4100, startedAt: 1234567, baseUrl: "http://127.0.0.1:3210/api/v1", sessionToken: "tok" }
		},
		createMessageHandler: () => ({
			handle: async (msg) => {
				handled.push(msg)
				return true
			},
		}),
		onReady: async () => {
			// Kick off an RPC without awaiting its reply before start() finishes.
			inFlightRpc = coordinator.requestBackend({
				type: "settings.persist.request",
				ifVersion: 1,
				patch: { scale: 1.1 },
			})
		},
	})

	const backend = await coordinator.start()
	assert.equal(backend.baseUrl, "http://127.0.0.1:3210/api/v1")
	assert.equal(handled.length, 1)
	assert.equal(handled[0].id, "early-1")

	// Fulfill the in-flight RPC after start() has completed.
	spawnOptions.onMessage({
		v: 1,
		id: sent[0].id,
		at: Date.now(),
		body: { type: "settings.persist.result", version: 2, ok: true, changedPaths: ["scale"] },
	})
	const reply = await inFlightRpc
	assert.equal(reply.body.ok, true)
	assert.equal(reply.body.version, 2)
})

test("spawn: launch captures startedAt at fork time and spawnSidecar forwards it", async () => {
	const child = new EventEmitter()
	child.exitCode = null
	child.killed = false
	child.kill = () => {}
	child.send = () => {}

	const before = Date.now()
	const result = await spawnSidecar({
		entry: "/tmp/backend.js",
		launch: (opts) => launch({
			...opts,
			forkImpl: () => {
				queueMicrotask(() => {
					child.emit("message", {
						v: 1,
						id: "r1",
						at: Date.now(),
						body: { type: "ready", port: 3210, apiVersion: "v1", pid: 42, sessionToken: "s".repeat(32), startupMs: 5 },
					})
				})
				return child
			},
		}),
	})
	const after = Date.now()
	assert.equal(Number.isInteger(result.startedAt), true)
	assert.ok(result.startedAt >= before && result.startedAt <= after)
})

test("runtime-coordinator remote mode: forwards creator/ai handlers, shares creatorRequests for cancel, and clears timers on false/throw", async (t) => {
	const sent = []
	let connectorOnMessage = null
	let capturedHandlerOptions = null
	const child = { pid: 901, send: (m) => sent.push(m), kill() {} }
	let abortedObserved = false

	const coordinator = createSidecarRuntimeCoordinator({
		getRemoteBackend: () => ({ sshAlias: "host", hostPort: 48330 }),
		getInitBody: async () => ({ providerKeys: {}, localHttpConfig: { enabled: false }, appInfo: {} }),
		onCreatorRequest: async ({ operation }, { signal }) => {
			if (operation === "run-workflow") {
				return await new Promise((_resolve, reject) => {
					signal.addEventListener("abort", () => {
						abortedObserved = true
						reject(new Error("aborted"))
					}, { once: true })
				})
			}
			return { ok: true }
		},
		onAiState: () => {},
		onAiHostRequest: async ({ operation }) => ({ operation, ok: true }),
		connectRemoteBackend: async (opts) => {
			connectorOnMessage = opts.onMessage
			return {
				child,
				baseUrl: "http://127.0.0.1:48330/api/v1",
				sessionToken: "secret",
				close: async () => {},
			}
		},
		createMessageHandler: (opts) => {
			capturedHandlerOptions = opts
			const creatorRequests = new Map()
			return {
				handle: async (raw) => {
					if (raw?.body?.type === "bad.message") return false
					if (raw?.body?.type === "throw.message") throw new Error("boom")
					if (raw?.body?.type === "ai.host.request") {
						const res = await opts.onAiHostRequest(raw.body)
						opts.send({ v: 1, id: raw.id, at: Date.now(), body: { type: "ai.host.result", ...res } })
						return true
					}
					if (raw?.body?.type === "creator.cancel") {
						creatorRequests.get(raw.id)?.abort()
						return true
					}
					if (raw?.body?.type === "creator.request") {
						const controller = new AbortController()
						creatorRequests.set(raw.id, controller)
						try {
							const res = await opts.onCreatorRequest(raw.body, { signal: controller.signal })
							opts.send({ v: 1, id: raw.id, at: Date.now(), body: { type: "creator.result", ok: true, result: res } })
						} catch {
							if (!controller.signal.aborted) {
								opts.send({ v: 1, id: raw.id, at: Date.now(), body: { type: "creator.result", ok: false } })
							}
						} finally {
							creatorRequests.delete(raw.id)
						}
						return true
					}
					return true
				},
			}
		},
	})

	await coordinator.start()
	assert.equal(typeof capturedHandlerOptions.onCreatorRequest, "function")
	assert.equal(typeof capturedHandlerOptions.onAiState, "function")
	assert.equal(typeof capturedHandlerOptions.onAiHostRequest, "function")

	const hostReply = await connectorOnMessage({ v: 1, id: "host-1", at: Date.now(), body: { type: "ai.host.request", operation: "context", payload: {} } })
	assert.equal(hostReply.body.type, "ai.host.result")
	assert.equal(hostReply.body.operation, "context")

	const creatorPending = connectorOnMessage({ v: 1, id: "cr-1", at: Date.now(), body: { type: "creator.request", operation: "run-workflow", payload: {} } })
	await connectorOnMessage({ v: 1, id: "cr-1", at: Date.now(), body: { type: "creator.cancel" } })
	const creatorResult = await creatorPending
	assert.equal(abortedObserved, true)
	assert.equal(creatorResult, undefined)

	// Also verify false/throw in replyTypes settles immediately without hanging 65s
	const origSetTimeout = global.setTimeout
	const origClearTimeout = global.clearTimeout
	const clearedTimers = []
	const unrefdTimers = []
	global.setTimeout = (fn, ms) => {
		const handle = origSetTimeout(fn, ms)
		const origUnref = handle.unref?.bind(handle)
		handle.unref = () => {
			unrefdTimers.push(ms)
			return origUnref?.()
		}
		return handle
	}
	global.clearTimeout = (handle) => {
		clearedTimers.push(handle)
		return origClearTimeout(handle)
	}
	t.after(() => {
		global.setTimeout = origSetTimeout
		global.clearTimeout = origClearTimeout
	})

	assert.equal(await connectorOnMessage({ v: 1, id: "dialog-bad", at: Date.now(), body: { type: "dialog.request", mode: "file" } }), undefined)
	// When handler returns false/throw for a replyType, timer is unref'd and cleared immediately.
	const creatorOk = await connectorOnMessage({ v: 1, id: "cr-2", at: Date.now(), body: { type: "creator.request", operation: "get-state", payload: {} } })
	assert.equal(creatorOk.body.ok, true)
	assert.ok(unrefdTimers.includes(65_000))
	assert.ok(clearedTimers.length >= 2)
})

test("single-instance: default maxWaitMs exceeds PLUGIN_SHUTDOWN_TIMEOUT_MS (6000ms) and waits up to 8000ms", async () => {
	let nowMs = 0
	let attempts = 0
	const granted = await waitForSingleInstanceLock({
		app: {
			requestSingleInstanceLock: () => {
				attempts += 1
				return nowMs >= 4500
			},
		},
		retryDelayMs: 500,
		sleep: async (ms) => { nowMs += ms },
		now: () => nowMs,
	})
	assert.equal(granted, true)
	assert.ok(nowMs >= 4500)
	assert.ok(attempts > 1)

	let failNowMs = 0
	const timedOut = await waitForSingleInstanceLock({
		app: { requestSingleInstanceLock: () => false },
		retryDelayMs: 1000,
		sleep: async (ms) => { failNowMs += ms },
		now: () => failNowMs,
	})
	assert.equal(timedOut, false)
	assert.equal(failNowMs, 8000)
})

test("orphan-cleanup: uses 150ms default pollIntervalMs on win32 and checks process.kill(pid, 0) cleanly", async () => {
	const delays = []
	const origSetTimeout = global.setTimeout
	global.setTimeout = (fn, ms) => {
		delays.push(ms)
		return origSetTimeout(fn, 0)
	}
	try {
		const dir = fs.mkdtempSync(path.join(os.tmpdir(), "openpet-wave5-orphan-"))
		const file = path.join(dir, "pids.json")
		const entry = { pid: 999999, startedAt: 1, processName: "node.exe" }
		fs.writeFileSync(file, JSON.stringify({ processes: [entry] }))
		let calls = 0
		const res = await cleanupOrphansAsync({
			file,
			isAlive: () => (++calls === 1 ? entry : false),
			kill: () => {},
			waitOptions: { platform: "win32" },
		})
		assert.deepEqual(res, { checked: 1, killed: 1 })
		assert.deepEqual(delays, [150])
		fs.rmSync(dir, { recursive: true, force: true })
	} finally {
		global.setTimeout = origSetTimeout
	}

	const t0 = Date.now()
	const identity = await inspectProcessIdentityAsync(999999, {
		platform: "win32",
		killProcess: () => {
			throw Object.assign(new Error("no such process"), { code: "ESRCH" })
		},
	})
	assert.equal(identity, null)
	assert.ok(Date.now() - t0 < 200)

	// Also verify default ledger exposes injectable pollIntervalMs
	const dir2 = fs.mkdtempSync(path.join(os.tmpdir(), "openpet-wave5-ledger-"))
	const file2 = path.join(dir2, "backend", "pids.json")
	fs.mkdirSync(path.dirname(file2), { recursive: true })
	fs.writeFileSync(file2, JSON.stringify({ processes: [{ pid: 888, startedAt: 1, processName: "node.exe" }] }))
	const ledger = createDefaultSidecarPidLedger({
		app: { getPath: () => dir2 },
		platform: "win32",
		pollIntervalMs: 5,
		killProcess: (_pid, signal) => {
			if (signal === 0) throw Object.assign(new Error("gone"), { code: "ESRCH" })
		},
	})
	assert.deepEqual(await ledger.sweep(), { checked: 1, killed: 0 })
	fs.rmSync(dir2, { recursive: true, force: true })
})

test("settings-persistence-queue: shifts and rejects permanent validation errors without wedging subsequent saves", async () => {
	for (const errProps of [
		{ code: "VALIDATION_FAILED" },
		{ status: 400 },
		{ status: 403 },
		{ status: 422 },
	]) {
		const calls = []
		const errors = []
		const queue = createSettingsPersistenceQueue({
			isReady: () => true,
			persist: async (entry) => {
				calls.push(entry.id)
				if (entry.id === "bad") throw Object.assign(new Error("invalid settings"), errProps)
				return `ok:${entry.id}`
			},
			onError: (err, entry) => errors.push([err.message, entry.id]),
		})

		const pBad = queue.enqueue({ id: "bad" })
		const pGood = queue.enqueue({ id: "good" })
		await assert.rejects(pBad, /invalid settings/)
		assert.equal(await pGood, "ok:good")
		assert.equal(queue.pendingCount(), 0)
		assert.deepEqual(calls, ["bad", "good"])
		assert.deepEqual(errors, [["invalid settings", "bad"]])
	}
})

test("settings-sidecar-bridge: hydrate recovers and runs even after a preceding handle() rejection", async () => {
	let current = { scale: 1 }
	let rejectHostEffect = true
	const bridge = createSettingsSidecarBridge({
		getBackend: () => ({ baseUrl: "http://127.0.0.1:4321/api/v1", sessionToken: "tok" }),
		fetchImpl: async (_url, init = {}) => {
			if (init.method === "PATCH") return new Response(JSON.stringify({ ok: true, data: { version: 4 } }))
			return new Response(JSON.stringify({ ok: true, data: { version: 3, values: { scale: 1.3 } } }))
		},
		petService: {
			getSettings: () => current,
			applySettings: (next) => { current = next; return next },
		},
		applyHostSettings: async ({ settings }) => {
			if (rejectHostEffect) throw new Error("transient host effect error")
			current = settings
			return settings
		},
	})

	await assert.rejects(bridge.handle({ type: "settings.changed", paths: ["scale"], version: 2 }), /transient host effect error/)
	rejectHostEffect = false
	const hydrated = await bridge.hydrate()
	assert.equal(hydrated.scale, 1.3)
})

test("register-service-ipc: re-reads fresh settings after async sidecar calls", async () => {
	const handlers = new Map()
	let settings = {
		scale: 1,
		localHttp: { enabled: true, host: "127.0.0.1", port: 8317, token: "old-token", backendMode: "local" },
	}
	registerServiceIpc({
		ipcMainService: { handle: (ch, fn) => handlers.set(ch, fn) },
		petService: {
			getSettings: () => settings,
			saveSettings: (next) => { settings = next; return settings },
		},
		localHttpService: {},
		normalizeLocalHttpConfig: (cur, next) => ({ ...cur, ...next }),
		createLocalHttpToken: () => "new-token",
		createServiceStatusView: (config, runtime) => ({ config, runtime }),
		sidecarRuntimeCoordinator: {
			getBackend: () => ({ baseUrl: "http://127.0.0.1:3200/api/v1", sessionToken: "tok" }),
			getState: () => ({ status: "ready" }),
		},
		fetchImpl: async (url) => {
			if (url.endsWith("/token/rotate") || url.endsWith("/config")) {
				// Simulate a concurrent unrelated setting update while sidecar HTTP is in flight.
				settings = { ...settings, scale: 1.4 }
			}
			return { ok: true, status: 200, text: async () => JSON.stringify({ ok: true, data: { enabled: true, host: "127.0.0.1", port: 8317 } }) }
		},
	})

	await handlers.get(IPC.SERVICE_ROTATE_TOKEN)()
	assert.equal(settings.scale, 1.4)
	assert.equal(settings.localHttp.token, "new-token")

	settings = { ...settings, scale: 1.0 }
	await handlers.get(IPC.SERVICE_SAVE_CONFIG)(null, { enabled: true, port: 8322 })
	assert.equal(settings.scale, 1.4)
	assert.equal(settings.localHttp.port, 8322)
})

test("voice TTS & bubble chat: passes language/volume, releases audio lease on end/error, cleans up before-quit, and clamps multi-monitor drag", async () => {
	const appListeners = new Map()
	const fakeApp = { on: (evt, fn) => appListeners.set(evt, fn) }
	const leaseService = createCompanionAudioLeaseService({
		getSettings: () => ({ companion: { enabled: true, voice: { enabled: true, language: "en-US", volume: 0.45 }, quietHours: { enabled: false } } }),
	})

	const primary = { workArea: { x: 0, y: 0, width: 1000, height: 800 } }
	const secondary = { workArea: { x: 1000, y: 0, width: 1200, height: 900 } }
	const screen = {
		getDisplayMatching: () => primary,
		getDisplayNearestPoint: ({ x }) => (x >= 1000 ? secondary : primary),
		getPrimaryDisplay: () => primary,
	}

	class FakeWin {
		constructor(opts) { this.bounds = { ...opts }; this.visible = false; this.destroyed = false; this.webContents = { send() {} } }
		isDestroyed() { return this.destroyed }
		isVisible() { return this.visible }
		showInactive() { this.visible = true }
		show() { this.visible = true }
		hide() { this.visible = false }
		moveTop() {}
		setBounds(b) { this.bounds = { ...this.bounds, ...b } }
		getBounds() { return { ...this.bounds } }
		setIgnoreMouseEvents() {}
		setAlwaysOnTop() {}
		setVisibleOnAllWorkspaces() {}
		on() {}
		once() {}
		loadFile() { return Promise.resolve() }
	}

	const { createPetBubbleChatWindowManager } = loadWithElectronStub("../../apps/desktop/src/windows/pet-bubble-chat-window", {
		BrowserWindow: FakeWin,
		screen,
		app: { on() {} },
	})

	const manager = createPetBubbleChatWindowManager({
		BrowserWindow: FakeWin,
		screen,
		app: fakeApp,
		settingsService: {
			get: () => ({
				petBubbleChat: { enabled: true, autoPopup: true, autoHide: true },
				companion: { enabled: true, voice: { enabled: true, language: "en-US", volume: 0.45 } },
			}),
		},
		getPetWindow: () => ({ isDestroyed: () => false, getBounds: () => ({ x: 300, y: 300, width: 120, height: 120 }) }),
		companionAudioLeaseService: leaseService,
	})

	const state = manager.showMessage({ text: "Hello world", source: "ai", kind: "dialogue", role: "pet", requestId: "req-tts" })
	assert.equal(state.voiceUtterance.language, "en-US")
	assert.equal(state.voiceUtterance.volume, 0.45)
	assert.equal(leaseService.getSnapshot().active, true)

	// Multi-monitor drag onto secondary display must clamp against secondary workArea, not primary.
	const dragged = manager.dragWindowTo({ x: 1450, y: 200 })
	assert.equal(dragged.bounds.x, 1450)

	// before-quit on injected app must release activeVoiceLease
	assert.equal(appListeners.has("before-quit"), true)
	appListeners.get("before-quit")()
	assert.equal(leaseService.getSnapshot().active, false)

	// Verify renderer.js applies utterance.lang & utterance.volume and invokes releaseVoiceLease on onend/onerror
	const rendererSrc = fs.readFileSync(path.join(__dirname, "..", "..", "apps", "desktop", "src", "windows", "pet-bubble-chat", "renderer.js"), "utf8")
	const preloadSrc = fs.readFileSync(path.join(__dirname, "..", "..", "apps", "desktop", "src", "windows", "pet-bubble-chat-preload.js"), "utf8")
	assert.match(preloadSrc, /COMPANION_AUDIO_LEASE_RELEASE:\s*'companion:audio-lease-release'/)
	assert.match(preloadSrc, /releaseVoiceLease:/)

	const spoken = []
	const released = []
	const makeEl = (id) => ({
		id, hidden: false, disabled: false, textContent: "", value: "", className: "", dataset: {}, children: [],
		classList: { toggle() {}, add() {}, remove() {}, contains() { return false } },
		addEventListener() {}, appendChild() {}, replaceChildren() {},
	})
	const els = Object.fromEntries([
		"bubble-shell", "bubble-card", "close-button", "codex-details-button", "bubble-stream", "bubble-items",
		"new-message-button", "last-user-message", "error-message", "mini-input-form", "mini-input", "send-button",
	].map((id) => [id, makeEl(id)]))

	const ctx = {
		console, setTimeout, clearTimeout,
		window: {
			addEventListener() {}, setTimeout, clearTimeout,
			requestAnimationFrame: (cb) => cb(),
			getSelection: () => "",
			SpeechSynthesisUtterance: class { constructor(t) { this.text = t } },
			speechSynthesis: {
				cancel() {},
				speak(u) { spoken.push(u) },
			},
			petBubbleChatAPI: {
				getState: async () => ({
					visible: true,
					mode: "speech",
					message: { id: "m1", role: "pet", text: "Hello world", source: "ai" },
					voiceUtterance: { id: "voice:req-tts", text: "Hello world", language: "en-US", volume: 0.45 },
				}),
				setInteracting: async () => ({}),
				setHitTestMode: async () => ({}),
				releaseVoiceLease: async (p) => { released.push(p); return { released: true } },
				onStateChanged: () => {},
			},
		},
		document: {
			getElementById: (id) => els[id],
			querySelector: () => els["bubble-card"],
			createElement: (tag) => makeEl(tag),
			addEventListener() {},
			activeElement: null,
		},
	}
	ctx.window.document = ctx.document
	ctx.globalThis = ctx
	vm.runInNewContext(rendererSrc, ctx)
	await new Promise((resolve) => setImmediate(resolve))

	assert.equal(spoken.length, 1)
	assert.equal(spoken[0].lang, "en-US")
	assert.equal(spoken[0].volume, 0.45)
	spoken[0].onend()
	assert.deepEqual(released.map((item) => ({ signalId: item.signalId })), [{ signalId: "voice:req-tts" }])

	leaseService.dispose()
})

test("targeted hardening: renderer.js, register-pet-runtime-ipc.js, window.js, pet-chat-window.js, system-cursor-service.js, app-log-service.js", async () => {
	// 1. renderer.js checks
	const rendererSource = fs.readFileSync(path.join(__dirname, "..", "..", "apps", "desktop", "renderer.js"), "utf8")
	assert.equal(rendererSource.includes("state.currentAnimation?.atlas?.columns"), true)
	assert.equal(rendererSource.includes("customCursorFocusRequested"), false)

	// 2. register-pet-runtime-ipc.js null-guard & systemCursorService?.getStatus?.()
	const ipcHandlers = new Map()
	const ipcListeners = new Map()
	const rendererSettingsCalls = []
	let currentSettings = { petBehavior: { home: { enabled: true, anchor: null } } }
	registerPetRuntimeIpc({
		ipcMainService: {
			handle: (ch, fn) => ipcHandlers.set(ch, fn),
			on: (ch, fn) => ipcListeners.set(ch, fn),
		},
		browserWindowService: { fromWebContents: () => null },
		petService: {
			getAnimations: () => ({ actions: [] }),
			getSettings: () => currentSettings,
			applySettings: (next) => { currentSettings = next; return next },
			saveSettings: (next) => { currentSettings = next; return next },
		},
		petMovementPolicy: {
			normalizePetBehaviorSettings: (b) => b,
			createHomeAnchorFromWindow: () => ({ displayId: "1", x: 10, y: 20 }),
		},
		persistCanonicalSettings: async () => {},
		createPetRendererSettings: (s, cursorStatus) => {
			rendererSettingsCalls.push({ s, cursorStatus })
			return s
		},
		sendToPetWindow: () => {},
		getPetWindow: () => null,
		systemCursorService: { getStatus: () => ({ supported: true, platform: "win32", active: true, helperPid: 77 }) },
	})
	assert.equal(ipcHandlers.get(IPC.PET_GET_BOUNDS)({ sender: {} }), null)

	// Trigger PET_DRAG_ENDED with a live window to verify systemCursorService?.getStatus?.() is forwarded
	const ipcHandlers2 = new Map()
	const ipcListeners2 = new Map()
	registerPetRuntimeIpc({
		ipcMainService: { handle: (ch, fn) => ipcHandlers2.set(ch, fn), on: (ch, fn) => ipcListeners2.set(ch, fn) },
		browserWindowService: { fromWebContents: () => ({ getBounds: () => ({ x: 0, y: 0, width: 100, height: 100 }) }) },
		petService: {
			getAnimations: () => ({ actions: [] }),
			getSettings: () => currentSettings,
			applySettings: (next) => next,
			saveSettings: (next) => next,
		},
		petMovementPolicy: {
			normalizePetBehaviorSettings: (b) => b,
			createHomeAnchorFromWindow: () => ({ displayId: "1", x: 10, y: 20 }),
		},
		persistCanonicalSettings: async () => {},
		createPetRendererSettings: (s, cursorStatus) => {
			rendererSettingsCalls.push({ s, cursorStatus })
			return s
		},
		sendToPetWindow: () => {},
		getPetWindow: () => null,
		systemCursorService: { getStatus: () => ({ supported: true, platform: "win32", active: true, helperPid: 77 }) },
	})
	await ipcListeners2.get(IPC.PET_DRAG_ENDED)({ sender: {} })
	assert.deepEqual(rendererSettingsCalls.at(-1).cursorStatus, { supported: true, platform: "win32", active: true, helperPid: 77 })

	// 3. window.js null-guard & HTML escaping (+ pet-chat-window.js & pet-bubble-chat-window.js)
	const loadedUrls = []
	class StubWin {
		constructor() { this.destroyed = false; this.pos = null; this.visible = false; this.webContents = { send() {} } }
		isDestroyed() { return this.destroyed }
		isVisible() { return this.visible }
		setPosition(x, y) { this.pos = [x, y] }
		setVisibleOnAllWorkspaces() {}
		setAlwaysOnTop() {}
		setIgnoreMouseEvents() {}
		loadFile() { return Promise.reject(new Error("<script>alert(1)</script>")) }
		loadURL(u) { loadedUrls.push(u); return Promise.resolve() }
		on() {}
		once() {}
	}
	const stubScreen = {
		getPrimaryDisplay: () => ({ workArea: { x: 0, y: 0, width: 1200, height: 800 } }),
		getDisplayMatching: () => ({ workArea: { x: 0, y: 0, width: 1200, height: 800 } }),
	}
	const { createSettingsWindow } = loadWithElectronStub("../../apps/desktop/src/windows/window", {})
	const settingsWin = createSettingsWindow(null, { BrowserWindow: StubWin, screen: stubScreen })
	const { createPetChatWindowManager } = loadWithElectronStub("../../apps/desktop/src/windows/pet-chat-window", { BrowserWindow: StubWin, screen: stubScreen, app: { on() {} } })
	const chatMgr = createPetChatWindowManager({
		BrowserWindow: StubWin,
		screen: stubScreen,
		app: { on() {} },
		settingsService: { get: () => ({ desktopChat: {} }), save: (s) => s },
	})
	chatMgr.open()
	const { createPetBubbleChatWindowManager } = loadWithElectronStub("../../apps/desktop/src/windows/pet-bubble-chat-window", { BrowserWindow: StubWin, screen: stubScreen, app: { on() {} } })
	const bubbleMgr = createPetBubbleChatWindowManager({
		BrowserWindow: StubWin,
		screen: stubScreen,
		app: { on() {} },
		settingsService: { get: () => ({ petBubbleChat: { enabled: true, autoHide: false } }) },
	})
	bubbleMgr.open()
	await new Promise((resolve) => setImmediate(resolve))
	assert.ok(settingsWin.pos)
	assert.equal(loadedUrls.length, 3)
	for (const url of loadedUrls) {
		assert.equal(decodeURIComponent(url).includes("<script>"), false)
		assert.equal(decodeURIComponent(url).includes("&lt;script&gt;alert(1)&lt;/script&gt;"), true)
	}

	// 4. system-cursor-service.js: rejects 0 width/height and uses platform-neutral error message
	const fixtureRoot = fs.mkdtempSync(path.join(os.tmpdir(), "openpet-wave5-cursor-"))
	const helperPath = path.join(fixtureRoot, "OpenPetSystemCursor")
	const imagePath = path.join(fixtureRoot, "cursor.png")
	fs.writeFileSync(helperPath, "#!/bin/sh\n")
	fs.chmodSync(helperPath, 0o755)
	fs.writeFileSync(imagePath, Buffer.from("png"))
	const child = new EventEmitter()
	child.pid = 3131
	child.stdout = new PassThrough()
	child.stderr = new PassThrough()
	child.kill = () => true
	const svc = createSystemCursorService({
		platform: "darwin",
		projectRoot: fixtureRoot,
		userDataPath: fixtureRoot,
		appLogService: { record: () => {} },
		resolveHelperPath: () => helperPath,
		prepareCursorAsset: async () => imagePath,
		spawnProcess: () => {
			queueMicrotask(() => child.stdout.write(`${JSON.stringify({ event: "ready", version: "v1" })}\n`))
			return child
		},
		versionFactory: () => "v1",
	})
	await svc.apply({ enabled: true, assetPath: imagePath, width: 0, height: 0, hotspotX: 0, hotspotY: 0 })
	const savedConfig = JSON.parse(fs.readFileSync(path.join(fixtureRoot, "system-cursor-runtime", "config.json"), "utf8"))
	assert.equal(savedConfig.width, 32)
	assert.equal(savedConfig.height, 32)
	assert.equal(savedConfig.hotspotX, 0)
	const svcSource = fs.readFileSync(path.join(__dirname, "..", "..", "apps", "desktop", "src", "native", "system-cursor-service.js"), "utf8")
	assert.equal(svcSource.includes("macOS system cursor helper"), false)
	child.emit("exit", 0, null)
	fs.rmSync(fixtureRoot, { recursive: true, force: true })

	// 5. app-log-service.js: compact reads full log before retaining error/warn entries
	const logDir = fs.mkdtempSync(path.join(os.tmpdir(), "openpet-wave5-log-"))
	const logger = createAppLogService({ logDir, maxEntries: 20 })
	logger.record({ level: "error", event: "old.critical.error", message: "must survive compaction" })
	for (let i = 0; i < 40; i += 1) {
		logger.record({ level: "debug", event: `dbg.${i}`, message: `noise ${i}` })
	}
	const entries = logger.read({ limit: 50 })
	assert.equal(entries.some((e) => e.event === "old.critical.error"), true)
	assert.equal(entries.length, 20)
	fs.rmSync(logDir, { recursive: true, force: true })
})
