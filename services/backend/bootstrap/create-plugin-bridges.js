import { createRequire } from "node:module"
import { resolve } from "node:path"

import { ApiError } from "../http/middleware.js"
import { createPluginRuntimeServer } from "../bridge/plugin-runtime-server.js"
import { createPluginCommandServer } from "../bridge/plugin-command-server.js"
import { omitImageProviderOwnerFields } from "../bridge/creator-image-request.js"
import { runCreatorProviderCall, runCreatorVideoCall } from "../bridge/creator-provider-call.js"
import { createProcessLedger } from "../domains/plugins/process-ledger.js"
import { containedFile, containedRelative } from "./runtime-helpers.js"

const require = createRequire(import.meta.url)
const { normalizeNetworkRequest, requestPluginNetwork } = require("../../../packages/shared/runtime/plugin-network-client.cjs")
const { deriveCreatorStudioRepairToken } = require("../../../packages/shared/runtime/creator-studio-repair-auth.cjs")

const CREATOR_STUDIO_PLUGIN_ID = "openpet.creator-studio"

function defaultAssertCreatorStudioOwnership(pluginId, capabilityLabel) {
	if (pluginId !== CREATOR_STUDIO_PLUGIN_ID) {
		throw new ApiError("PERMISSION_DENIED", `Plugin ${String(pluginId || "")} does not have Creator Studio ${capabilityLabel} ownership`, {
			details: { pluginId: pluginId ?? null },
		})
	}
}

/** Creates the plugin runtime server, command server, process ledger, and Creator Studio repair/provider bridges. */
export function createPluginBridges({
	runtime,
	shell,
	logger,
	getHatchAgent,
	usesCreatorVideoActionPipeline,
	assertCreatorStudioOwnership = defaultAssertCreatorStudioOwnership,
	resolveCreatorReferencePath = (dataDir, reference, label) => containedFile(dataDir, reference?.path || resolve(dataDir, String(reference?.relativePath || "")), label),
} = {}) {
	let runtimeServer
	const processLedger = createProcessLedger({ userDataDir: runtime.userDataDir, logger })
	const creatorDataDir = (pluginId) => {
		if (!runtime.plugins?.runtimeDirs) throw new ApiError("BACKEND_UNAVAILABLE", "Creator plugin data directory is unavailable")
		return runtime.plugins.runtimeDirs(pluginId).dataDir
	}

	const creatorBridge = {
		repair: async (payloadOrPluginId = {}, optionsOrPayload = {}, maybeOptions = {}) => {
			const hasPluginArg = typeof payloadOrPluginId === "string"
			const payload = hasPluginArg ? (optionsOrPayload && typeof optionsOrPayload === "object" ? optionsOrPayload : {}) : payloadOrPluginId
			const options = hasPluginArg
				? (maybeOptions && typeof maybeOptions === "object" ? maybeOptions : {})
				: (optionsOrPayload && typeof optionsOrPayload === "object" ? optionsOrPayload : {})
			const callerPluginId = hasPluginArg ? payloadOrPluginId : (payload?.pluginId ?? options?.pluginId)
			if (callerPluginId !== undefined) assertCreatorStudioOwnership(callerPluginId, "repair")
			const { command, runId, actionId } = payload ?? {}
			const { signal } = options ?? {}
			if (command !== "retry-action" && command !== "retry-identity") throw new ApiError("VALIDATION_FAILED", "Invalid Creator repair command")
			if (typeof runId !== "string" || !/^[a-zA-Z0-9][a-zA-Z0-9_-]{0,127}$/.test(runId)) throw new ApiError("VALIDATION_FAILED", "Invalid Creator repair run id")
			if (command === "retry-action" && (typeof actionId !== "string" || !/^[a-z][a-z-]*$/.test(actionId))) {
				throw new ApiError("VALIDATION_FAILED", "Invalid Creator repair action id")
			}
			await getHatchAgent().renewBudgetWindow({ runId, reason: command, force: true })
			const { result } = await runtime.plugins.runCreatorBackendCommand(command, { runId, ...(command === "retry-action" ? { actionId } : {}) }, { signal })
			return result
		},
		modelSettings: () => {
			if (!runtime.ai?.getConfig) throw new ApiError("BACKEND_UNAVAILABLE", "Image model settings are unavailable")
			const config = runtime.ai.getConfig()
			const videoConfig = runtime.ai.getVideoConfig?.() || null
			return {
				ok: true,
				config: {
					provider: config.provider,
					baseUrl: config.baseUrl,
					model: config.model,
					organization: config.organization,
					project: config.project,
					timeoutMs: config.timeoutMs,
					maxConcurrentJobs: config.maxConcurrentJobs,
					hasApiKey: config.hasApiKey,
					modelCatalog: config.modelCatalog,
					creatorWorkflowModelPolicy: config.creatorWorkflowModelPolicy,
					...(videoConfig ? {
						videoGeneration: {
							provider: videoConfig.provider,
							baseUrl: videoConfig.baseUrl,
							model: videoConfig.model,
							timeoutMs: videoConfig.timeoutMs,
							maxConcurrentJobs: videoConfig.maxConcurrentJobs,
							hasApiKey: videoConfig.hasApiKey,
							modelCatalog: videoConfig.modelCatalog,
						},
					} : {}),
				},
			}
		},
		modelHealthCheck: (_pluginId, { signal } = {}) => runtime.ai.checkHealth({ signal }),
		modelImageGenerate: async (pluginId, payload = {}, { signal, actionImageRetry, actionEvaluatorRetry } = {}) => {
			if (!runtime.ai?.generateImage) throw new ApiError("BACKEND_UNAVAILABLE", "Image model generation is unavailable")
			const dataDir = creatorDataDir(pluginId)
			const output = payload.output && typeof payload.output === "object" ? payload.output : {}
			const dataRelativeDir = containedRelative(dataDir, output.dataRelativeDir, "Creator image output")
			const referenceImages = Array.isArray(payload.referenceImages) ? payload.referenceImages.map((reference) => ({
				...reference,
				path: resolveCreatorReferencePath(dataDir, reference, "Creator reference image"),
			})) : []
			const canUseRetryAllowance = (actionImageRetry || actionEvaluatorRetry) && !usesCreatorVideoActionPipeline(runtime.ai.getVideoConfig?.())
			return runCreatorProviderCall({
				pluginId,
				payload,
				signal,
				actionImageRetry: canUseRetryAllowance ? actionImageRetry : undefined,
				actionEvaluatorRetry: canUseRetryAllowance ? actionEvaluatorRetry : undefined,
				hatchAgentFactory: getHatchAgent,
				operation: ({ signal: operationSignal, runProviderAttempt }) => runtime.ai.generateImage({
					...omitImageProviderOwnerFields(payload),
					referenceImages,
					referenceDataDir: dataDir,
					output: { dataDir, dataRelativeDir },
					signal: operationSignal,
				}, { runProviderAttempt }),
			})
		},
		modelVideoGenerate: async (pluginId, payload = {}, { signal } = {}) => {
			assertCreatorStudioOwnership(pluginId, "video generation")
			if (!runtime.ai?.generateVideo) throw new ApiError("BACKEND_UNAVAILABLE", "Video model generation is unavailable")
			const dataDir = creatorDataDir(pluginId)
			const output = payload.output && typeof payload.output === "object" ? payload.output : {}
			const dataRelativeDir = containedRelative(dataDir, output.dataRelativeDir, "Creator video output")
			const referenceImages = Array.isArray(payload.referenceImages) ? payload.referenceImages.map((reference) => ({
				...reference,
				path: resolveCreatorReferencePath(dataDir, reference, "Creator video reference image"),
			})) : []
			return runCreatorVideoCall({
				pluginId,
				payload,
				signal,
				hatchAgentFactory: getHatchAgent,
				operation: ({ signal: operationSignal }) => runtime.ai.generateVideo({
					...omitImageProviderOwnerFields(payload),
					referenceImages,
					output: { ...output, dataDir, dataRelativeDir },
					signal: operationSignal,
				}),
			})
		},
		hatchPetPlan: async (pluginId, payload, { signal } = {}) => {
			assertCreatorStudioOwnership(pluginId, "hatch-pet planning")
			return getHatchAgent().planSprite({ runId: String(payload?.runId || ""), userIntent: String(payload?.userIntent || ""), signal })
		},
		hatchPetEvaluate: async (pluginId, payload, { signal, actionEvaluatorRetry } = {}) => {
			assertCreatorStudioOwnership(pluginId, "hatch-pet evaluation")
			const dataDir = creatorDataDir(pluginId)
			const board = payload?.board && typeof payload.board === "object" ? payload.board : {}
			const boardPath = containedFile(dataDir, resolve(dataDir, String(board.relativePath || "")), "Creator review board")
			return getHatchAgent().evaluateSprite({
				runId: String(payload?.runId || ""),
				scope: String(payload?.scope || ""),
				board: { path: boardPath, relativePath: String(board.relativePath || ""), sha256: String(board.sha256 || ""), regions: Array.isArray(board.regions) ? board.regions : [] },
				qa: payload?.qa && typeof payload.qa === "object" ? payload.qa : {},
				signal,
				...(actionEvaluatorRetry && !usesCreatorVideoActionPipeline(runtime.ai.getVideoConfig?.())
					? { actionEvaluatorRetry, finalPackageActionId: payload?.finalPackageActionId }
					: {}),
			})
		},
	}

	const pluginFacade = {
		get: (id) => runtime.plugins?.get?.(id),
		definition: (id) => runtime.plugins?.definition?.(id),
		config: (id) => runtime.plugins?.config?.(id),
		runtimeDirs: (id) => runtime.plugins?.runtimeDirs?.(id),
		appendLog: (entry) => runtime.plugins?.appendLog?.(entry),
		submitTriggerProposal: (pluginId, payload) => runtime.actions.submitProposal({ ...payload, sourcePluginId: pluginId }),
		handleCommandCapability: (pluginId, capability, payload, options) => runtimeServer.handleCapability(pluginId, capability, payload, options),
	}

	runtimeServer = createPluginRuntimeServer({
		shell,
		plugins: pluginFacade,
		settings: runtime.settings,
		creator: creatorBridge,
		creatorStudioRepairToken: deriveCreatorStudioRepairToken(runtime.sessionToken),
		jobs: { insert: (input) => runtime.enqueueJob(input) },
		logs: { appendPlugin: (entry) => runtime.plugins.appendLog(entry) },
		network: {
			fetch: (plugin, payload, { signal } = {}) => {
				const manifest = plugin?.manifest ?? plugin
				const { url, request } = normalizeNetworkRequest(manifest, payload)
				return requestPluginNetwork({ manifest, url, request, signal })
			},
		},
		logger,
	})

	const commandServer = createPluginCommandServer({
		plugins: pluginFacade,
		jobs: { insert: (input) => runtime.enqueueJob(input) },
		openActionImageRetry: (scope) => getHatchAgent().openActionImageRetry(scope),
		openActionEvaluatorRetry: (scope) => !usesCreatorVideoActionPipeline(runtime.ai.getVideoConfig?.()) ? getHatchAgent().openActionEvaluatorRetry(scope) : null,
		processLedger,
		logger,
	})

	const closeBridges = async () => {
		await runtimeServer?.close?.()
		await commandServer?.close?.()
	}

	return {
		runtimeServer,
		commandServer,
		processLedger,
		closeBridges,
	}
}
