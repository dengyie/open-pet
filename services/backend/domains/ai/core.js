import { createRequire } from "node:module"
import { randomUUID } from "node:crypto"
import { createAiService, StructuredToolArgumentsError } from "./provider.js"
import { createAiTalkService } from "./talk.js"
import { createAiTalkStore } from "./talk-store.js"
import { ApiError } from "../../http/middleware.js"

const require = createRequire(import.meta.url)
const { createPetUtteranceLogService } = require("../../../../apps/desktop/src/services/pet-utterance-log-service.js")
const { createBehaviorOrchestratorService } = require("../../../../apps/desktop/src/services/behavior-orchestrator-service.js")
const { resolveHatchPetCompletionConfig, createHatchPetAgentPublicConfig } = require("../../../../apps/desktop/src/services/hatch-pet-agent-contracts.js")

function classifyCompletionError(error) {
  const { providerStatus } = error || {}
  if (Number.isInteger(providerStatus) && providerStatus >= 400 && providerStatus <= 599) {
    return { category: "provider_http", upstreamStatus: providerStatus }
  }
  if (error?.name === "TimeoutError") return { category: "provider_timeout" }
  if (error?.name === "ProviderResponseParseError") return { category: "provider_invalid_response" }
  if (error instanceof StructuredToolArgumentsError) return { category: "tool_arguments" }
  return { category: "internal" }
}

export function createAiSettingsAdapter({ settings, mutationAuthority, mutationCoordinator = null, emit = null }) {
  let pendingMutation = null
  const applyUpdate = (updater) => {
    const current = settings.read()
    const next = updater(structuredClone(current.values))
    mutationAuthority.patch({ ifVersion: current.version, patch: { ai: next.ai || {} } })
    return settings.read().values
  }
  const update = (updater) => {
    if (typeof mutationCoordinator?.runHttp === "function") {
      const run = mutationCoordinator.runHttp(async () => {
        const current = settings.read()
        const next = updater(structuredClone(current.values))
        await mutationAuthority.patch({ ifVersion: current.version, patch: { ai: next.ai || {} } })
        const deferred = mutationCoordinator.consumeDeferredEvents?.() ?? []
        for (const [name, payload] of deferred) emit?.(name, payload)
        return settings.read().values
      })
      pendingMutation = run
      return run
    }
    return applyUpdate(updater)
  }
  const flush = () => {
    const current = pendingMutation
    pendingMutation = null
    return current ?? Promise.resolve(settings.read().values)
  }
  return { get: () => settings.read().values, update, save: (next) => update(() => next), flush }
}

export function createAiDomain({ settings, secrets, repository, getActivePetPack, emit, logger, fetchImpl, mutationAuthority, mutationCoordinator = null, onSnapshot } = {}) {
  if (!repository?.loadState || !repository?.commitState) throw new TypeError("AI domain requires a conversation repository")
  if (!settings?.read || !mutationAuthority?.patch) throw new TypeError("AI domain requires the settings mutation authority")
  if (!secrets?.get) throw new TypeError("AI domain requires provider secrets")
  const hasMutationCoordinator = typeof mutationCoordinator?.runHttp === "function"
  const settingsService = createAiSettingsAdapter({ settings, mutationAuthority, mutationCoordinator, emit })
  const rawBehavior = createBehaviorOrchestratorService({ settingsService })
  const wrapBehaviorMutation = (method, resolveResult) => (...args) => {
    const result = rawBehavior[method](...args)
    if (!hasMutationCoordinator) return result
    return settingsService.flush().then(() => (resolveResult ? resolveResult(result) : result))
  }
  const behavior = hasMutationCoordinator
    ? {
        ...rawBehavior,
        saveConfig: wrapBehaviorMutation("saveConfig", () => rawBehavior.getConfig()),
        evaluate: wrapBehaviorMutation("evaluate"),
        clearDecisions: wrapBehaviorMutation("clearDecisions", () => rawBehavior.getConfig().decisions),
      }
    : rawBehavior
  const appLogService = { record: (entry) => logger?.[entry.level || "info"]?.(entry.message, entry.details) }
  const store = createAiTalkStore({ repository })
  store.replaceProviderConversations(settings.read().values.ai?.conversations || {}, { importOnly: true })
  const provider = createAiService({
    settingsService,
    secretService: { getSecretValue: (ref) => secrets.get(ref) },
    conversationStore: { load: store.getProviderConversations, save: store.replaceProviderConversations },
    fetchImpl,
    appLogService,
  })
  let activePack = null
  let packRefresh = null
  const utterances = createPetUtteranceLogService({ aiTalkStore: store, appLogService })
  const talk = createAiTalkService({ aiService: provider, aiTalkStore: store, petPackService: { getActivePetPack: () => activePack }, appLogService, petUtteranceLogService: utterances })

  const hatchCompletionConfig = () => {
    const aiConfig = settings.read().values.ai || {}
    const resolved = resolveHatchPetCompletionConfig({ aiConfig, hatchPetConfig: aiConfig.hatchPet })
    return { ...resolved, apiKeyRef: resolved.source === "hatch-pet-override" ? "ai.hatch-pet" : "ai.default" }
  }
  const getHatchConfig = () => {
    const effective = hatchCompletionConfig()
    const stored = provider.getConfig().hatchPet
    return {
      ...stored,
      hasApiKey: Boolean(secrets.get(effective.apiKeyRef)),
      configSource: effective.source,
      effectiveProvider: effective.provider,
      effectiveBaseUrl: createHatchPetAgentPublicConfig({ ...stored, baseUrl: effective.baseUrl }).baseUrl,
      effectiveModel: effective.model,
    }
  }

  const snapshot = () => ({
    config: provider.getConfig(),
    hatchConfig: getHatchConfig(),
    behavior: behavior.getConfig(),
    persona: activePack ? talk.getPersonaProfile() : null,
    messages: activePack ? talk.getConversation("") : [],
    petPackId: activePack?.manifest?.id || "",
  })
  const publishSnapshot = () => {
    const value = snapshot()
    onSnapshot?.(value)
    return value
  }
  const hydratePack = async () => {
    if (!packRefresh) {
      packRefresh = Promise.resolve().then(() => getActivePetPack?.()).then((pack) => {
        if (!pack?.manifest?.id) throw new Error("Active pet pack is unavailable")
        activePack = structuredClone(pack)
        return publishSnapshot()
      }).finally(() => { packRefresh = null })
    }
    return packRefresh
  }
  const requirePack = async () => { await hydratePack() }
  const requests = new Map()
  const chat = async (input, { onState, signal } = {}) => {
    const requestId = input.requestId || randomUUID()
    if (requests.has(requestId)) throw Object.assign(new Error("AI request is already active"), { code: "CONFLICT" })
    const controller = new AbortController()
    const abort = () => controller.abort()
    signal?.addEventListener("abort", abort, { once: true })
    if (signal?.aborted) abort()
    requests.set(requestId, controller)
    try {
      await requirePack()
      const petPackId = activePack.manifest.id
      const result = await talk.streamChat({ ...input, requestId, signal: controller.signal, onState: (state) => {
        onState?.(state)
        emit?.("ai.chat-delta", state)
      } })
      return { ...result, petPackId }
    } finally {
      requests.delete(requestId)
      signal?.removeEventListener("abort", abort)
      publishSnapshot()
    }
  }
  const cancel = (requestId) => {
    const controller = requests.get(requestId)
    controller?.abort()
    return { requestId, canceled: Boolean(controller) }
  }
  const saveKey = async (capability, value) => {
    const ref = capability === "vision" ? "ai.vision" : "ai.default"
    const result = value === null ? await secrets.clear(ref) : await secrets.set(ref, value)
    publishSnapshot()
    return result
  }
  const saveConfig = (input) => {
    const result = provider.saveConfig(input)
    if (result && typeof result.then === "function") {
      return result.then((resolved) => {
        publishSnapshot()
        return resolved
      })
    }
    publishSnapshot()
    return result
  }
  const invokeTalk = async (method, ...args) => {
    await requirePack()
    try { return await talk[method](...args) } finally { publishSnapshot() }
  }
  const complete = async ({ method, request, capability = "chat" }, { signal } = {}) => {
    const fields = {
      complete: ["messages", "tools", "requestId"],
      completeVision: ["messages", "tools", "requestId"],
      completeStructuredTool: ["messages", "tool", "timeoutMs"],
      chat: ["message", "conversationId"],
    }
    if (!Object.hasOwn(fields, method) || !request || typeof request !== "object" || Array.isArray(request)
      || Object.keys(request).some((field) => !fields[method].includes(field))) {
      throw new ApiError("VALIDATION_FAILED", "Unsupported completion request fields")
    }
    if (!["chat", "hatch-pet", "hatch-pet-vision"].includes(capability)
      || capability !== "chat" && method !== "completeStructuredTool") {
      throw new ApiError("VALIDATION_FAILED", "Unsupported completion capability")
    }
    const configOverride = capability === "hatch-pet"
      ? hatchCompletionConfig()
      : capability === "hatch-pet-vision"
        ? provider.getEffectiveVisionConfig()
        : null
    const input = { ...request, signal, ...(configOverride ? { configOverride } : {}) }
    try {
      return await provider[method](input)
    } catch (error) {
      if (error instanceof ApiError || signal?.aborted) throw error
      const completionError = classifyCompletionError(error)
      logger?.warn?.("AI completion failed", { method, capability, completionError })
      throw new ApiError("INTERNAL", "后端内部错误", { cause: error, details: { completionError } })
    } finally {
      publishSnapshot()
    }
  }
  const dispose = async () => {
    for (const controller of requests.values()) controller.abort()
    talk.dispose()
    talk.interruptPendingMemoryJobs("shutdown_interrupted")
    await talk.flushMemoryJobs()
  }
  return { provider, talk, store, behavior, utterances, snapshot, getHatchConfig, complete, publishSnapshot, hydratePack, requirePack, chat, cancel, saveKey, saveConfig, invokeTalk, dispose }
}
