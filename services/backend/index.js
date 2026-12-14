// OpenPet 后端 sidecar 入口
//
// 由 Shell(Electron 主进程)通过 child_process.fork 启动 —— ADR-002 / ADR-004。
// 启动顺序见 README「启动顺序(与 spike 1 有意不同)」。
//
// 本文件只做编排。业务路由从 M2 起注册在 routes/ 下,现在只有 /health。

import { createServer } from "node:http"
import { randomBytes } from "node:crypto"
import { readFileSync } from "node:fs"
import { createRequire } from "node:module"
import { dirname, join, resolve } from "node:path"
import { fileURLToPath } from "node:url"
import { EVENT_BACKEND_SHUTTING_DOWN, EVENT_PET_PACK_ACTIVATED, EVENT_SETTINGS_CHANGED, SETTINGS_TRUSTED_PATHS } from "@openpet/contracts"

import { createRouter } from "./http/router.js"
import {
	accessLog, ApiError, backendJsonBody, bearerAuth, cors,
	createAccessLogBuffer, errorBoundary, loopbackOnly, requestId,
} from "./http/middleware.js"
import { createShellClient } from "./bridge/shell-client.js"
import { createProviderKeyStore } from "./secrets/provider-keys.js"
import { createSettingsStore } from "./domains/settings.js"
import { createSettingsCommands } from "./domains/settings-commands.js"
import { createAboutService } from "./domains/about.js"
import { createLocalHttpManager } from "./domains/local-http.js"
import { createPetPackService } from "./domains/pet-packs.js"
import { createActionService } from "./domains/actions.js"
import { createCatalogService } from "./domains/catalog.js"
import { createInitializedPluginService } from "./domains/plugins/index.js"
import { createProcessLedger } from "./domains/plugins/process-ledger.js"
import { createEventHub } from "./events/hub.js"
import { recoverJobs } from "./jobs/recovery.js"
import { createQueue } from "./jobs/queue.js"
import { createRunner } from "./jobs/runner.js"
import { createJobDispatcher } from "./jobs/dispatcher.js"
import { registerEventRoutes } from "./routes/events.js"
import { initializeBackendRuntime, registerHealthRoutes } from "./routes/health.js"
import { createSettingsMutationAuthority, createSettingsMutationCoordinator, parsePatch, registerSettingsRoutes } from "./routes/settings.js"
import { registerAboutRoutes } from "./routes/about.js"
import { registerServiceRoutes } from "./routes/service.js"
import { registerPetPackRoutes } from "./routes/pet-packs.js"
import { registerActionRoutes } from "./routes/actions.js"
import { registerCatalogRoutes } from "./routes/catalog.js"
import { registerJobRoutes } from "./routes/jobs.js"
import { registerPluginRoutes } from "./routes/plugins.js"
import { registerAiRoutes, registerAiSecretRoutes } from "./routes/ai.js"
import { createAiService } from "./domains/ai/image-generation.js"
import { createAiDomain } from "./domains/ai/core.js"
import { registerAiRuntimeRoutes } from "./routes/ai-runtime.js"
import { createConversationsRepository } from "./store/repositories/conversations.js"
import { upgradeAiJsonStore } from "./store/upgrade-ai-json.js"
import { openDatabase } from "./store/db.js"
import { migrate } from "./store/migrate.js"
import { migrateFromJson, needsJsonImport } from "./store/migrate-from-json.js"
import { createJobsRepository } from "./store/repositories/jobs.js"
import { createLogsRepository } from "./store/repositories/logs.js"
import { createPluginJobHandlers, createImageJobHandlers, createHatchJobHandlers } from "./jobs/handlers/index.js"
import { createCreatorDomain } from "./domains/creator/index.js"
import { createCreatorJobHandlers } from "./jobs/handlers/creator.js"
import { registerCreatorRoutes } from "./routes/creator.js"
import { createResidentAiContext } from "./resident-context.js"
import { createPluginBridges } from "./bootstrap/create-plugin-bridges.js"
import {
	containedFile,
	createAiHostRequester,
	createAiRouteProxy,
	createHatchAgentFactory,
	createInitialRuntimeState,
	createLogger,
	hostEffectValues,
} from "./bootstrap/runtime-helpers.js"

const require = createRequire(import.meta.url)
const { createHatchPetAgentService } = require("../../apps/desktop/src/services/hatch-pet-agent-service.js")
const { usesCreatorVideoActionPipeline } = require("../../examples/plugins/creator-studio/lib/video-provider-capabilities.js")

const repoRoot = join(dirname(fileURLToPath(import.meta.url)), "../..")
const packageJson = JSON.parse(readFileSync(join(repoRoot, "package.json"), "utf8"))

const INIT_TIMEOUT_MS = 10_000
const SHUTDOWN_GRACE_MS = 5_000
const EXIT_NO_IPC = 64
const EXIT_INIT_TIMEOUT = 65
const EXIT_HTTP_FAILED = 66
const EXIT_UNCAUGHT = 70
const CREATOR_STUDIO_PLUGIN_ID = "openpet.creator-studio"

// ⚠️ 这两行必须在任何 await 之前执行。
// ESM 的顶层 await 会推迟模块求值,而 Shell 在 fork 返回后就可能立刻发 init;
// 先挂监听并缓存,才不会丢掉握手的第一条消息。
const inbox = []
let deliver = (raw) => {
	inbox.push(raw)
}
process.on("message", (raw) => deliver(raw))

const logger = createLogger()

if (typeof process.send !== "function") {
	logger.error("backend 必须由 Shell fork 启动,当前缺少 IPC 通道", {
		hint: "调试用法见 services/backend/README.md「独立运行」",
	})
	process.exit(EXIT_NO_IPC)
}

const shell = createShellClient({
	send: (envelope, callback) => process.send(envelope, callback),
	exit: (code) => process.exit(code),
	logger,
})

// ⚠️ 顺序敏感,三步不能调:
//   1. 先注册 init 的等待者
//   2. 再把 deliver 指向 shellClient
//   3. 最后排空 inbox
// 若把排空提到注册之前,已经到达的 init 会在 pending/waiters/handlers 都为空时
// 进入 receive(),被静默丢弃,后端随后等 10 秒超时退出。
const initPromise = shell.waitFor("init", { timeoutMs: INIT_TIMEOUT_MS })
deliver = (raw) => shell.receive(raw)
for (const raw of inbox.splice(0)) shell.receive(raw)

const privateInputs = new Map()
const runtime = createInitialRuntimeState(randomBytes(32).toString("hex"))
const getHatchAgent = createHatchAgentFactory({ runtime, logger, createHatchPetAgentService })
const assertCreatorStudioOwnership = (pluginId, capabilityLabel) => {
	if (pluginId !== CREATOR_STUDIO_PLUGIN_ID) {
		throw new ApiError("PERMISSION_DENIED", `Plugin ${String(pluginId || "")} does not have Creator Studio ${capabilityLabel} ownership`, {
			details: { pluginId: pluginId ?? null },
		})
	}
}
const resolveCreatorReferencePath = (dataDir, reference, label) =>
	containedFile(dataDir, reference?.path || resolve(dataDir, String(reference?.relativePath || "")), label)

const initEnvelope = await initPromise.catch((error) => {
	logger.error("等待 Shell 的 init 超时,退出", { timeoutMs: INIT_TIMEOUT_MS, error: String(error) })
	process.exit(EXIT_INIT_TIMEOUT)
	return null
})

runtime.secrets = createProviderKeyStore({
	providerKeys: initEnvelope.body.providerKeys ?? {},
	persist: async ({ providerId, value }) => {
		const reply = await shell.request(
			{ type: "secrets.persist.request", providerId, value },
			{ expectedType: "secrets.persist.result" },
		)
		if (reply.body.providerId !== providerId) throw new Error("Shell secret persistence response provider mismatch")
		if (reply.body.ok !== true) throw new Error(reply.body.error || "Shell secret persistence failed")
	},
	logger,
})
logger.setSanitizer(runtime.secrets.sanitizeLogValue)
// The store cloned providerKeys into closure memory. Drop the init envelope's
// plaintext reference so ordinary diagnostics cannot retain a second copy.
delete initEnvelope.body.providerKeys
delete initEnvelope.body.secrets
runtime.userDataDir = initEnvelope.body.userDataDir ?? null
runtime.legacyToken = initEnvelope.body.legacyToken ?? null
runtime.appInfo = initEnvelope.body.appInfo ?? {}
runtime.residentBackend = initEnvelope.body.residentBackend === true
runtime.residentAiContext = runtime.residentBackend ? createResidentAiContext() : null
const legacyLocalHttpConfig = initEnvelope.body.localHttpConfig ?? { enabled: false, host: "127.0.0.1", port: 0 }
const requestedHttpPort = initEnvelope.body.httpPort ?? 0
if (!Number.isInteger(requestedHttpPort) || requestedHttpPort < 0 || requestedHttpPort > 65_535) {
	logger.error("init 中的 Backend HTTP 端口无效", { code: "INVALID_HTTP_PORT" })
	process.exit(EXIT_INIT_TIMEOUT)
}

const accessLogs = createAccessLogBuffer({ max: 200 })
const router = createRouter({ basePath: "/api/v1" })
// ADR-015:事件总线是唯一的失效通知来源。SSE 订阅、设置变更、Job/恢复钩子都走它。
const eventHub = createEventHub({ logger })
runtime.events = eventHub
const emitEvent = (name, payload) => eventHub.publish(name, payload)
const emitSettingsEvent = (name, payload) => {
	eventHub.publish(name, payload)
	if (name === "settings.changed") shell.send({ type: "settings.changed", paths: payload.paths, version: payload.version })
}
const enqueueJob = (input) => {
	if (!runtime.enqueueJob) throw new Error("Job service unavailable")
	return runtime.enqueueJob(input)
}

shell.on(EVENT_PET_PACK_ACTIVATED, (envelope) => {
	eventHub.publish(EVENT_PET_PACK_ACTIVATED, envelope.body.payload)
	void runtime.aiChat?.hydratePack().catch((error) => logger.warn("AI pack hydration failed", { error: String(error) }))
})

router.use(requestId())
router.use(errorBoundary({ logger }))
router.use(accessLog({ buffer: accessLogs, logger, appendHttp: (entry) => runtime.logs?.appendHttp?.(entry) }))
router.use(loopbackOnly())
router.use(cors())
router.use(bearerAuth({ getSessionToken: () => runtime.sessionToken }))
router.use(backendJsonBody())

// 03 篇 §4.1。注意 /health 也在 bearerAuth 之后 —— 未鉴权一律 401,不设例外。
registerHealthRoutes({
	router,
	runtime,
	includeBusinessRoutes: false,
	deps: {
		logger,
		cleanup: () => Promise.all([
			Promise.resolve().then(() => runtime.logs?.cleanup?.()),
			Promise.resolve().then(() => runtime.ai?.cleanupExpiredWebImageCandidates?.({
				retainedContentHashes: runtime.creator?.referencedImageContentHashes?.() ?? [],
			})),
		]),
	},
})

// Routes are assembled before storage initialization, so resolve the store
// from runtime when each request runs.
const runtimeSettingsStore = {
	read: (...args) => runtime.settings.read(...args),
	patch: (...args) => runtime.settings.patch(...args),
}
const settingsMutationCoordinator = createSettingsMutationCoordinator({ emit: emitSettingsEvent })
const settingsMutationAuthority = createSettingsMutationAuthority({ store: runtimeSettingsStore, coordinator: settingsMutationCoordinator })
registerSettingsRoutes({
	router,
	store: runtimeSettingsStore,
	commands: createSettingsCommands({ shell }),
	secrets: runtime.secrets,
	mutationCoordinator: settingsMutationCoordinator,
	mutationAuthority: settingsMutationAuthority,
	awaitHostApply: async ({ paths, version }) => {
		const snapshot = runtime.settings.read()
		const reply = await shell.request({ type: "settings.apply.request", paths, version, values: hostEffectValues(snapshot.values, paths) })
		if (reply?.body?.ok !== true) throw new Error(reply?.body?.error || "Shell settings host effect failed")
		return reply
	},
	emit: emitSettingsEvent,
})

runtime.about = createAboutService({ pkg: packageJson, runtime: runtime.appInfo })
registerAboutRoutes(router, { about: runtime.about, jobs: { insert: enqueueJob } })

runtime.service = createLocalHttpManager({
	settings: runtime.settings,
	secrets: { localHttpToken: runtime.legacyToken },
	shell,
	petState: () => runtime.petState,
	logger,
})
if (legacyLocalHttpConfig.enabled) {
	try {
		await runtime.service.start(legacyLocalHttpConfig)
	} catch (error) {
		logger.error("MCP HTTP server startup failed", { error: String(error) })
	}
}
registerServiceRoutes(router, { manager: runtime.service })
registerAiSecretRoutes(router, { secrets: runtime.secrets, onChanged: () => runtime.aiChat?.publishSnapshot() })

const aiHostRequest = createAiHostRequester({ runtime, shell })
registerAiRuntimeRoutes(router, {
	getDomain: () => runtime.aiChat,
	getImageDomain: () => runtime.ai,
	shell,
	secrets: runtime.secrets,
	residentBackend: runtime.residentBackend,
	jobs: {
		insert: (input) => {
			if (!runtime.enqueueJob) throw new ApiError("BACKEND_UNAVAILABLE", "Job service unavailable")
			return runtime.enqueueJob(input)
		},
	},
	present: (result, context) => aiHostRequest("present", { result, context }),
	getActions: async () => (await aiHostRequest("context")).actions,
})
registerAiRoutes(router, { jobs: { insert: enqueueJob }, ai: createAiRouteProxy(runtime) })

runtime.catalog = createCatalogService({ root: repoRoot, db: runtime.db, getDb: () => runtime.db, logger, shell, emit: emitEvent })
registerCatalogRoutes(router, { catalog: runtime.catalog, jobs: { insert: (input) => runtime.enqueueJob?.(input) } })
runtime.petPacks = createPetPackService({ shell, jobs: { insert: (input) => runtime.enqueueJob?.(input) }, logger })
registerPetPackRoutes(router, { packs: runtime.petPacks })
runtime.actions = createActionService({ shell, jobs: { insert: (input) => runtime.enqueueJob?.(input) }, emit: emitEvent, logger })
registerActionRoutes(router, { actions: runtime.actions })
registerEventRoutes({ router, hub: eventHub })

const server = createServer((req, res) => { void router.handle(req, res) })
server.keepAliveTimeout = 65_000
server.headersTimeout = 66_000
// SSE 是长连接,不能让 Node 按固定时长掐断请求。
server.requestTimeout = 0
server.on("error", (error) => {
	logger.error("HTTP server 出错", { error: String(error) })
	shell.send({ type: "degraded", reason: "http-server-error" })
	process.exit(EXIT_HTTP_FAILED)
})

await initializeBackendRuntime({
	runtime,
	userDataDir: runtime.userDataDir,
	shell,
	logger,
	deps: {
		beforeStore: () => createProcessLedger({ userDataDir: runtime.userDataDir, logger }).sweep(),
		createSettingsStore,
		openDatabase,
		migrate,
		migrateFromJson,
		upgradeAiJsonStore,
		needsJsonImport,
		createJobsRepository,
		createLogsRepository,
		recoverJobs: (options) => recoverJobs({ ...options, requeueRecovered: false }),
		emit: emitEvent,
		initializePlugins: () => {
			const bridges = createPluginBridges({
				runtime,
				shell,
				logger,
				getHatchAgent,
				usesCreatorVideoActionPipeline,
				assertCreatorStudioOwnership,
				resolveCreatorReferencePath,
			})
			runtime.commandServer = bridges.commandServer
			runtime.closePluginBridges = bridges.closeBridges
			return createInitializedPluginService({
				db: runtime.db,
				jobs: runtime.jobs,
				logs: runtime.logs,
				bridge: shell,
				dialog: shell,
				root: repoRoot,
				userDataDir: runtime.userDataDir,
				settings: runtime.settings,
				mutationAuthority: settingsMutationAuthority,
				logger,
				emit: emitEvent,
				runtimeBridgeServer: bridges.runtimeServer,
				commandServer: bridges.commandServer,
				processLedger: bridges.processLedger,
			})
		},
	},
	bind: () => new Promise((resolveBind, rejectBind) => {
		const onError = (error) => { server.removeListener("listening", onListening); rejectBind(error) }
		const onListening = () => { server.removeListener("error", onError); resolveBind() }
		server.once("error", onError)
		server.once("listening", onListening)
		server.listen(requestedHttpPort, "127.0.0.1")
	}),
})

const drainQueuedJobs = () => {
	while (true) {
		const next = runtime.queue.next()
		if (!next) break
		void runtime.runner.run(next).catch((error) => logger.error("恢复 Job 执行失败", { jobId: next.id, error: String(error) }))
	}
}

if (!runtime.degraded && runtime.jobs) {
	runtime.aiChat = createAiDomain({
		settings: runtime.settings,
		secrets: runtime.secrets,
		mutationAuthority: settingsMutationAuthority,
		mutationCoordinator: settingsMutationCoordinator,
		repository: createConversationsRepository({ db: runtime.db }),
		getActivePetPack: async () => (await aiHostRequest("context")).pack,
		emit: emitEvent,
		onSnapshot: (snapshot) => { if (!runtime.residentBackend) shell.send({ type: "ai.state", snapshot }) },
		fetchImpl: globalThis.fetch,
		logger,
	})
	runtime.ai = createAiService({
		settings: {
			read: () => runtimeSettingsStore.read(),
			patch: (request, options) => settingsMutationAuthority.patch(request, options),
		},
		secrets: runtime.secrets,
		fetchImpl: globalThis.fetch,
		logger,
		userDataDir: runtime.userDataDir,
		mutationCoordinator: settingsMutationCoordinator,
		emitSettingsChanged: emitSettingsEvent,
		applyModelConfig: runtime.residentBackend ? undefined : async ({ path: settingPath, capability, version, config }) => {
			const modelKey = capability === "videoGeneration" || settingPath === "models.videoGeneration" ? "videoGeneration" : "imageGeneration"
			const reply = await shell.request({ type: "settings.apply.request", paths: [settingPath], version, values: { models: { [modelKey]: config } } })
			if (reply?.body?.ok !== true) throw new ApiError("BACKEND_UNAVAILABLE", "Shell could not apply model provider settings")
		},
	})
	runtime.queue = createQueue({
		repo: runtime.jobs,
		logger,
		emit: emitEvent,
		onJobTerminal: (job, meta) => {
			if (meta?.reason === "queue-timeout" && job?.id) {
				const expiredInput = privateInputs.get(job.id)
				privateInputs.delete(job.id)
				if (job.kind === "actions.import-frames" && typeof expiredInput?.selectionId === "string") {
					void runtime.actions?.clearSelection?.({ selectionId: expiredInput.selectionId })?.catch?.(() => {})
				}
			}
			if (job?.kind?.startsWith("creator.") || job?.kind?.startsWith("sprite.")) runtime.creator?.forgetJobInput?.(job.id)
			if (job?.kind === "plugin.command") runtime.commandServer?.forgetInput?.(job.id)
		},
	})
	runtime.creator = createCreatorDomain({
		db: runtime.db,
		shell: runtime.residentBackend ? null : shell,
		ai: runtime.ai,
		enqueueJob: (input) => runtime.enqueueJob?.(input),
		runPluginCommand: (command, payload, context = {}) => runtime.plugins?.runCreatorBackendCommand?.(command, payload, context),
		creatorDataDir: (pluginId) => runtime.plugins?.runtimeDirs?.(pluginId)?.dataDir,
		hatchPetAgent: getHatchAgent,
		emit: emitEvent,
		logger,
	})
	runtime.runner = createRunner({
		repo: runtime.jobs,
		queue: runtime.queue,
		logger,
		emit: emitEvent,
		tmpRoot: runtime.tmpDir ?? join(runtime.userDataDir, "backend", "tmp"),
		takePrivateInput: (jobId) => { const value = privateInputs.get(jobId); privateInputs.delete(jobId); return value },
		forgetPrivateInput: (jobId) => {
			privateInputs.delete(jobId)
			runtime.creator?.forgetJobInput?.(jobId)
			runtime.commandServer?.forgetInput?.(jobId)
		},
		onQueuedCancel: async (job, privateInput) => {
			if (job.kind === "actions.import-frames" && typeof privateInput?.selectionId === "string") {
				await runtime.actions.clearSelection({ selectionId: privateInput.selectionId })
			}
		},
		handlers: {
			"about.check-updates": async ({ report }) => { report({ phase: "checking", percent: 25 }); return runtime.about.checkUpdates() },
			"catalog.install": async ({ job, report, signal, finalize }) => {
				report({ phase: "installing", percent: 25 })
				if (signal.aborted) throw signal.reason ?? new Error("Job canceled")
				return finalize(() => runtime.catalog.installSelection(job.input?.selectionId))
			},
			"pet-pack.import": async ({ job, report, signal, finalize }) => runtime.petPacks.runImport({ ...job.input, signal, report, finalize }),
			"pet-pack.export": async ({ job, report, signal, finalize }) => runtime.petPacks.runExport({ ...job.input, signal, report, finalize }),
			"actions.import-frames": async ({ job, privateInput, report, signal, finalize }) => runtime.actions.runImportFrames({ ...(privateInput ?? job.input), signal, report, finalize }),
			...createPluginJobHandlers({ db: runtime.db, plugins: runtime.plugins, logger }),
			...createImageJobHandlers({ ai: runtime.ai }),
			...createHatchJobHandlers({ shell, logger }),
			...createCreatorJobHandlers({ creator: runtime.creator }),
		},
	})
	runtime.enqueueJob = createJobDispatcher({ queue: runtime.queue, runner: runtime.runner, publish: emitEvent, logger, privateInputs })
	// Recovery already persisted queued jobs. Enqueue by id so the queue does
	// not attempt to insert an existing SQLite row a second time.
	for (const job of runtime.jobs.list({ status: "queued", limit: 1_000 }).slice().reverse()) runtime.queue.enqueue(job.id)
	drainQueuedJobs()
} else {
	runtime.enqueueJob = () => { throw new Error("Job service unavailable") }
}

registerJobRoutes(router, {
	jobs: runtime.jobs ?? { byId: () => null },
	runner: runtime.runner,
	dispatcher: runtime.enqueueJob,
	canRetryJob: (job) => !(job?.kind?.startsWith("creator.") || job?.kind?.startsWith("sprite.")) || Boolean(runtime.creator?.getJobInput?.(job.id, null)),
})
if (runtime.creator) registerCreatorRoutes(router, { creator: runtime.creator })
// Plugin domain initializes after the HTTP listener is assembled. Keep route
// handlers bound to the current runtime service instead of the initial null.
const pluginRouteFacade = new Proxy({}, {
	get: (_target, property) => {
		if (property === "enqueueJob") return runtime.enqueueJob
		const service = runtime.plugins
		const value = service?.[property]
		return typeof value === "function" ? value.bind(service) : value
	},
})
registerPluginRoutes(router, { plugins: pluginRouteFacade })

const address = server.address()
shell.send({
	type: "ready",
	port: address.port,
	// 03 篇 §7 规则 5:apiVersion 是字符串 "v1",不是数字 1。
	apiVersion: "v1",
	pid: process.pid,
	sessionToken: runtime.sessionToken,
	startupMs: Date.now() - runtime.startedAt,
})
logger.info("backend ready", { port: address.port, pid: process.pid, startupMs: Date.now() - runtime.startedAt, routes: router.routes().length })

shell.on("shutdown", () => { void shutdown("shell-request", 0) })
shell.on("pet.stateSnapshot", (envelope) => {
	// ADR-003:PetService 留在主进程,后端只持有一份只读快照。
	runtime.petState = envelope.body.state ?? null
})
shell.on("power.suspend", () => {
	logger.info("收到 power.suspend")
	runtime.queue?.pause?.()
})
shell.on("power.resume", () => {
	logger.info("收到 power.resume")
	runtime.queue?.resume?.()
	if (!shuttingDown && runtime.queue && runtime.runner) drainQueuedJobs()
})
// Host-normalized settings are persisted only across the private process
// boundary. Renderer-originated HTTP PATCH requests cannot impersonate this.
shell.on("settings.persist.request", (envelope) => {
	void settingsMutationCoordinator.runTrusted(async () => {
		const body = envelope.body
		let result
		try {
			const request = parsePatch({ ifVersion: body.ifVersion, patch: body.patch }, { trusted: true })
			if (Object.keys(request.patch).some((path) => !SETTINGS_TRUSTED_PATHS.includes(path))) {
				throw new Error("trusted settings persistence path is not allowed")
			}
			const mutation = settingsMutationAuthority.patch(request, { publish: false })
			result = { version: mutation.version, ok: true, changedPaths: mutation.changedPaths }
			if (mutation.changedPaths.length > 0) settingsMutationCoordinator.publish(EVENT_SETTINGS_CHANGED, { paths: mutation.changedPaths, version: mutation.version })
		} catch (error) {
			const snapshot = runtime.settings.read()
			result = { version: snapshot.version, ok: false, changedPaths: [], error: error?.message || String(error), errorCode: error?.code || "INTERNAL" }
		}
		shell.reply(envelope.id, { type: "settings.persist.result", ...result })
	})
})

let shuttingDown = false

async function shutdown(reason, code) {
	if (shuttingDown) return
	shuttingDown = true
	logger.info("开始关闭", { reason })

	// 兜底:宽限期内没关干净就硬退,避免 Shell 那边等到超时再 SIGKILL。
	const hardExit = setTimeout(() => process.exit(code), SHUTDOWN_GRACE_MS)
	hardExit.unref()

	// 03 篇 §5:关闭前通知订阅方,让前端切掉本地缓存并准备重连。
	eventHub.publish(EVENT_BACKEND_SHUTTING_DOWN, { reason })
	eventHub.closeAll()
	await runtime.plugins?.stopAll?.()
	try {
		await runtime.plugins?.closeLogs?.()
	} catch (error) {
		logger.error("插件日志关闭失败", { error: String(error) })
	}
	await (runtime.closePluginBridges
		? runtime.closePluginBridges()
		: Promise.all([runtime.plugins?.runtimeBridgeServer?.close?.(), runtime.commandServer?.close?.()]))
	try {
		await runtime.service?.stop?.()
	} catch (error) {
		logger.error("MCP HTTP server shutdown failed", { error: String(error) })
	}
	await runtime.runner?.shutdown?.()
	if (typeof runtime.aiChat?.dispose === "function") {
		let disposeTimer = null
		try {
			await Promise.race([
				Promise.resolve().then(() => runtime.aiChat.dispose()),
				new Promise((resolveDispose) => { disposeTimer = setTimeout(resolveDispose, 1_500); disposeTimer.unref?.() }),
			])
		} catch (error) {
			logger.warn("AI chat dispose failed during shutdown", { error: String(error) })
		} finally {
			if (disposeTimer !== null) clearTimeout(disposeTimer)
		}
	}
	runtime.queue?.stop?.()
	await new Promise((resolveClose) => server.close(resolveClose))
	if (runtime.db !== null) runtime.db.close()
	shell.dispose()

	clearTimeout(hardExit)
	process.exit(code)
}

process.on("SIGTERM", () => void shutdown("SIGTERM", 0))
process.on("SIGINT", () => void shutdown("SIGINT", 0))
process.on("uncaughtException", (error) => {
	logger.error("未捕获异常", { error: String(error), stack: error?.stack })
	void shutdown("uncaughtException", EXIT_UNCAUGHT)
})
process.on("unhandledRejection", (reason) => {
	// 不退进程:单个请求的 promise 崩了不该带走整个后端。
	logger.error("未处理的 rejection", { reason: String(reason) })
})
