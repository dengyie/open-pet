import { createRequire } from "node:module"
import { randomUUID } from "node:crypto"
import { ApiError, sendSuccess } from "../http/middleware.js"
import { requestShellAiTalk } from "../bridge/ai-talk-request.js"
import { validateHatchConfig, validateHatchRunId, validateHatchStart } from "./ai.js"
import { streamAiChat } from "./ai-stream.js"

const require = createRequire(import.meta.url)
const { createAiConfigView, createAiPersonaProfileView, createAiPersonaDraftView, createAiMemoryProfileView, createAiBehaviorConfigView, createAiBehaviorResultView } = require("../../../apps/desktop/src/services/control-center-adapters.js")

export const AI_RUNTIME_ROUTES = Object.freeze([
  "GET /ai/state", "GET /ai/config", "PATCH /ai/config",
  "GET /ai/hatch/agents", "GET /ai/hatch/config", "PATCH /ai/hatch/config",
  "PUT /ai/hatch/key", "DELETE /ai/hatch/key", "POST /ai/hatch/capability",
  "GET /ai/hatch/runs/:runId", "POST /ai/hatch/start", "GET /ai/hatch/budget",
  "GET /ai/images/health", "GET /ai/images/models",
  "POST /ai/providers/:id/test", "GET /ai/providers/:id/models",
  "GET /ai/persona", "PUT /ai/persona", "POST /ai/persona/draft",
  "GET /ai/memories", "POST /ai/memories", "DELETE /ai/memories", "DELETE /ai/memories/:id",
  "GET /ai/conversations", "GET /ai/conversations/:id", "DELETE /ai/conversations/:id",
  "GET /ai/traces", "POST /ai/traces/export", "POST /ai/traces/diagnostics",
  "POST /ai/chat", "POST /ai/chat/:id/cancel",
  "GET /ai/behavior", "PATCH /ai/behavior", "GET /ai/behavior/rules", "POST /ai/behavior/rules",
  "PATCH /ai/behavior/rules/:id", "DELETE /ai/behavior/rules/:id",
  "POST /ai/behavior/dry-run", "POST /ai/behavior/evaluate", "POST /ai/behavior/replay",
  "POST /ai/behavior/diagnostics", "DELETE /ai/behavior/decisions",
  "POST /ai/utterances", "POST /ai/completions", "POST /ai/entrypoints/chat",
])

function object(value = {}) {
  if (!value || typeof value !== "object" || Array.isArray(value)) throw new ApiError("VALIDATION_FAILED", "Object payload is required")
  return value
}

const WRITABLE_BEHAVIOR_RULE_FIELDS = ["enabled", "priority", "when", "then"]

function pickBehaviorRulePatch(input) {
  const body = object(input)
  const patch = {}
  for (const field of WRITABLE_BEHAVIOR_RULE_FIELDS) {
    if (Object.hasOwn(body, field)) patch[field] = body[field]
  }
  return patch
}

function capability(id) {
  if (["chat", "ai.default"].includes(id)) return "chat"
  if (["vision", "ai.vision"].includes(id)) return "vision"
  throw new ApiError("NOT_FOUND", "AI provider capability not found")
}

export function registerAiRuntimeRoutes(router, { getDomain, getImageDomain, shell, secrets, jobs, present, getActions = async () => [], residentBackend = false } = {}) {
  const domain = () => {
    const ai = getDomain?.()
    if (!ai) throw new ApiError("BACKEND_UNAVAILABLE", "AI backend is unavailable")
    return ai
  }
  const talk = async (ctx, method, args = [], view = (value) => value) => sendSuccess(ctx, view(await domain().invokeTalk(method, ...args)))
  const imageDomain = () => {
    const image = getImageDomain?.()
    if (!image) throw new ApiError("BACKEND_UNAVAILABLE", "Image AI backend is unavailable")
    return image
  }
  const hostAi = (operation, payload = {}, timeoutMs = 60_000) => {
    if (residentBackend) throw new ApiError("BACKEND_UNAVAILABLE", "Desktop Shell AI capability is unavailable in resident Backend mode")
    return requestShellAiTalk(shell, operation, payload, { timeoutMs })
  }
  router.get("/ai/state", async (ctx) => { const ai = domain(); await ai.requirePack(); sendSuccess(ctx, ai.snapshot()) })
  router.get("/ai/config", (ctx) => sendSuccess(ctx, createAiConfigView(domain().provider.getConfig())))
  router.patch("/ai/config", async (ctx) => sendSuccess(ctx, createAiConfigView(await domain().saveConfig(object(ctx.body)))))
  router.get("/ai/hatch/agents", async (ctx) => sendSuccess(ctx, await hostAi("hatch.agents")))
  router.get("/ai/hatch/config", (ctx) => sendSuccess(ctx, domain().getHatchConfig()))
  router.patch("/ai/hatch/config", async (ctx) => {
    const body = object(ctx.body)
    if (Object.keys(body).some((key) => key !== "config")) throw new ApiError("VALIDATION_FAILED", "Hatch config request contains unsupported fields")
    const ai = domain()
    await ai.saveConfig({ hatchPet: validateHatchConfig(body.config) })
    sendSuccess(ctx, ai.getHatchConfig())
  })
  router.put("/ai/hatch/key", async (ctx) => {
    const body = object(ctx.body)
    if (Object.keys(body).some((key) => key !== "apiKey") || typeof body.apiKey !== "string" || !body.apiKey.trim() || body.apiKey.length > 4096) {
      throw new ApiError("VALIDATION_FAILED", "apiKey is invalid")
    }
    const result = await secrets?.set?.("ai.hatch-pet", body.apiKey)
    if (!result) throw new ApiError("BACKEND_UNAVAILABLE", "Hatch API key storage is unavailable")
    domain().publishSnapshot()
    return sendSuccess(ctx, { apiKeyRef: "ai.hatch-pet", hasApiKey: result.configured === true, updatedAt: new Date().toISOString() })
  })
  router.delete("/ai/hatch/key", async (ctx) => {
    const result = await secrets?.clear?.("ai.hatch-pet")
    if (!result) throw new ApiError("BACKEND_UNAVAILABLE", "Hatch API key storage is unavailable")
    domain().publishSnapshot()
    return sendSuccess(ctx, { apiKeyRef: "ai.hatch-pet", hasApiKey: false, updatedAt: new Date().toISOString() })
  })
  router.post("/ai/hatch/capability", async (ctx) => {
    if (ctx.body !== null && ctx.body !== undefined && Object.keys(object(ctx.body)).length) throw new ApiError("VALIDATION_FAILED", "Hatch capability request must be empty")
    return sendSuccess(ctx, await hostAi("hatch.capability.check"))
  })
  router.get("/ai/hatch/runs/:runId", async (ctx) => sendSuccess(ctx, await hostAi("hatch.run.status", { runId: validateHatchRunId(ctx.params.runId) })))
  router.post("/ai/hatch/start", async (ctx) => {
    if (!jobs?.insert) throw new ApiError("BACKEND_UNAVAILABLE", "Hatch Job service unavailable")
    const input = validateHatchStart(ctx.body)
    const job = jobs.insert({ id: "hatch-start:" + randomUUID(), kind: "hatch.run", resourceKey: "hatch:" + input.runId, input })
    return sendSuccess(ctx, { jobId: job.id }, 202)
  })
  router.get("/ai/hatch/budget", async (ctx) => {
    if (ctx.hasDuplicateQueryKeys || Object.keys(ctx.query || {}).some((key) => key !== "runId")) throw new ApiError("VALIDATION_FAILED", "Hatch budget query is invalid")
    return sendSuccess(ctx, await hostAi("hatch.budget", { runId: validateHatchRunId(ctx.query?.runId) }))
  })
  router.post("/ai/providers/:id/test", async (ctx) => {
    if (capability(ctx.params.id) !== "chat") throw new ApiError("VALIDATION_FAILED", "Connection test is available for chat")
    sendSuccess(ctx, await domain().provider.testConnection())
  })
  router.get("/ai/providers/:id/models", async (ctx) => {
    const ai = domain()
    const method = capability(ctx.params.id) === "vision" ? "discoverVisionModels" : "discoverModels"
    sendSuccess(ctx, await ai.provider[method]())
    ai.publishSnapshot()
  })
  router.get("/ai/persona", (ctx) => talk(ctx, "getPersonaProfile", [], createAiPersonaProfileView))
  router.put("/ai/persona", (ctx) => talk(ctx, "savePersonaOverride", [object(ctx.body)], createAiPersonaProfileView))
  router.post("/ai/persona/draft", (ctx) => talk(ctx, "generatePersonaDraft", [object(ctx.body)], createAiPersonaDraftView))
  router.get("/ai/memories", (ctx) => talk(ctx, "getMemoryProfile", [], createAiMemoryProfileView))
  router.post("/ai/memories", async (ctx) => {
    const ai = domain()
    await ai.requirePack()
    const input = object(ctx.body)
    if (typeof input.text !== "string" || !input.text.trim() || input.text.length > 500) throw new ApiError("VALIDATION_FAILED", "Memory text must contain 1 to 500 characters")
    ai.store.applyMemoryOperations({ petPackId: ai.snapshot().petPackId, operations: [{ ...input, operation: "create" }] })
    return talk(ctx, "getMemoryProfile", [], createAiMemoryProfileView)
  })
  router.delete("/ai/memories", (ctx) => talk(ctx, "clearPetPackMemories", [], createAiMemoryProfileView))
  router.delete("/ai/memories/:id", (ctx) => talk(ctx, "deleteMemory", [ctx.params.id], createAiMemoryProfileView))
  router.get("/ai/conversations", async (ctx) => {
    const ai = domain()
    await ai.requirePack()
    if (ctx.query.conversationId !== undefined) return talk(ctx, "getConversation", [ctx.query.conversationId])
    return talk(ctx, "listConversations", [{
      entrypoint: typeof ctx.query.entrypoint === "string" && ctx.query.entrypoint ? ctx.query.entrypoint : "control-center",
      petPackId: typeof ctx.query.petPackId === "string" ? ctx.query.petPackId : "",
    }])
  })
  router.get("/ai/conversations/:id", (ctx) => talk(ctx, "getConversation", [ctx.params.id]))
  router.delete("/ai/conversations/:id", async (ctx) => {
    const ai = domain()
    await ai.requirePack()
    try {
      const result = await ai.invokeTalk("deleteConversation", ctx.params.id)
      ai.publishSnapshot()
      sendSuccess(ctx, result && typeof result === "object" ? result : { deleted: true })
    } catch (error) {
      if (error?.code === "NOT_FOUND") throw new ApiError("NOT_FOUND", error.message)
      throw error
    }
  })
  router.get("/ai/traces", (ctx) => talk(ctx, "getLatestTraceSummary", [ctx.query]))
  router.post("/ai/traces/export", (ctx) => talk(ctx, "exportTrace", [object(ctx.body)]))
  router.post("/ai/traces/diagnostics", (ctx) => talk(ctx, "exportTraceDiagnostics", [{ filters: object(ctx.body), behaviorDecisions: domain().behavior.getConfig().decisions }]))
  router.post("/ai/chat", (ctx) => streamAiChat(ctx, { ai: domain(), present }))
  router.post("/ai/chat/:id/cancel", (ctx) => sendSuccess(ctx, domain().cancel(ctx.params.id)))
  router.get("/ai/behavior", (ctx) => sendSuccess(ctx, createAiBehaviorConfigView(domain().behavior.getConfig())))
  const saveBehavior = async (ctx, input) => {
    const ai = domain()
    const config = await ai.behavior.saveConfig(input)
    ai.publishSnapshot()
    sendSuccess(ctx, createAiBehaviorConfigView(config))
  }
  router.patch("/ai/behavior", (ctx) => saveBehavior(ctx, object(ctx.body)))
  router.get("/ai/behavior/rules", (ctx) => sendSuccess(ctx, domain().behavior.getConfig().rules))
  router.post("/ai/behavior/rules", (ctx) => {
    // Rule payloads pass through normalizeRule at the orchestrator layer, but
    // arbitrary extra fields would still be spread into settings.ai.behavior
    // verbatim, so only forward the known rule shape.
    const body = object(ctx.body)
    const rule = {
      ...pickBehaviorRulePatch(body),
      id: body.id || randomUUID()
    }
    const rules = domain().behavior.getConfig().rules
    if (rules.some(({ id }) => id === rule.id)) throw new ApiError("CONFLICT", "Behavior rule already exists")
    if (rules.length >= 50) throw new ApiError("VALIDATION_FAILED", "Behavior rule limit reached")
    return saveBehavior(ctx, { rules: [...rules, rule] })
  })
  router.patch("/ai/behavior/rules/:id", (ctx) => {
    const rules = domain().behavior.getConfig().rules
    if (!rules.some(({ id }) => id === ctx.params.id)) throw new ApiError("NOT_FOUND", "Behavior rule not found")
    const patch = pickBehaviorRulePatch(ctx.body)
    return saveBehavior(ctx, { rules: rules.map((rule) => rule.id === ctx.params.id ? { ...rule, ...patch, id: rule.id } : rule) })
  })
  router.delete("/ai/behavior/rules/:id", (ctx) => saveBehavior(ctx, { rules: domain().behavior.getConfig().rules.filter(({ id }) => id !== ctx.params.id) }))
  for (const [path, method] of [["dry-run", "dryRun"], ["evaluate", "evaluate"], ["replay", "replayDecision"]]) {
    router.post(`/ai/behavior/${path}`, async (ctx) => {
      const ai = domain()
      const result = await ai.behavior[method]({ ...object(ctx.body), actions: await getActions() })
      ai.publishSnapshot()
      sendSuccess(ctx, createAiBehaviorResultView(result))
    })
  }
  router.post("/ai/behavior/diagnostics", (ctx) => sendSuccess(ctx, domain().behavior.exportDiagnostics()))
  router.delete("/ai/behavior/decisions", async (ctx) => { const ai = domain(); const result = await ai.behavior.clearDecisions(); ai.publishSnapshot(); sendSuccess(ctx, result) })
  router.post("/ai/utterances", (ctx) => sendSuccess(ctx, domain().utterances.record(object(ctx.body))))
  router.post("/ai/entrypoints/chat", (ctx) => talk(ctx, "chatFromEntrypoint", [object(ctx.body)]))
  router.post("/ai/completions", async (ctx) => {
    const controller = new AbortController()
    const abort = () => controller.abort()
    ctx.res.once("close", abort)
    try { sendSuccess(ctx, await domain().complete(object(ctx.body), { signal: controller.signal })) }
    finally { ctx.res.removeListener("close", abort) }
  })
  router.get("/ai/images/health", async (ctx) => sendSuccess(ctx, await imageDomain().checkHealth({})))
  router.get("/ai/images/models", async (ctx) => sendSuccess(ctx, await imageDomain().discoverModels({})))
}
