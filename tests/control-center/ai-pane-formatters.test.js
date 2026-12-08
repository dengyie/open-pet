"use strict"

const assert = require("node:assert/strict")
const { test } = require("node:test")

test("getMainConversationId derives main conversation id only for non-empty petPackId", async () => {
	const { getMainConversationId } = await import("../../apps/control-center/src/hooks/ai/formatters.ts")
	assert.equal(getMainConversationId("cat"), "control-center:cat:main")
	assert.equal(getMainConversationId(""), undefined)
})

test("parseBehaviorRules validates JSON array input and rejects non-arrays", async () => {
	const { parseBehaviorRules } = await import("../../apps/control-center/src/hooks/ai/formatters.ts")
	assert.deepEqual(parseBehaviorRules(""), [])
	assert.deepEqual(parseBehaviorRules('[{"id":"rule-1","keywords":["hi"],"actionId":"wave"}]'), [
		{ id: "rule-1", keywords: ["hi"], actionId: "wave" },
	])
	assert.throws(() => parseBehaviorRules("{}"), /Behavior rules must be a JSON array/)
	assert.throws(() => parseBehaviorRules('"bad"'), /Behavior rules must be a JSON array/)
	assert.throws(() => parseBehaviorRules("{"), SyntaxError)
})

test("persona draft helpers round-trip fields and trim empty entries", async () => {
	const {
		personaToDraft,
		normalizePersonaListText,
		buildPersonaOverrideFromDraft,
	} = await import("../../apps/control-center/src/hooks/ai/formatters.ts")

	assert.deepEqual(normalizePersonaListText(" curious \n\n loyal \n  "), ["curious", "loyal"])

	const draft = personaToDraft({
		name: "Mimi",
		identity: "Desktop cat",
		coreTraits: ["playful", "observant"],
		boundaries: ["never delete files"],
	})
	assert.deepEqual(draft, {
		name: "Mimi",
		identity: "Desktop cat",
		tone: "",
		speakingStyle: "",
		relationshipToUser: "",
		actionStyle: "",
		coreTraitsText: "playful\nobservant",
		boundariesText: "never delete files",
	})

	const rebuilt = buildPersonaOverrideFromDraft({
		...draft,
		name: "  Mimi  ",
		tone: "   ",
		coreTraitsText: " playful \n \n observant ",
		boundariesText: " \n ",
	})
	assert.deepEqual(rebuilt, {
		name: "Mimi",
		identity: "Desktop cat",
		coreTraits: ["playful", "observant"],
	})
})

test("rebindTraceDiagnosticsFilters preserves filter scope granularity on pack switch", async () => {
	const { rebindTraceDiagnosticsFilters } = await import("../../apps/control-center/src/hooks/ai/formatters.ts")

	assert.deepEqual(
		rebindTraceDiagnosticsFilters({
			currentFilters: { petPackId: "old", conversationId: "control-center:old:main" },
			petPackId: "new",
			conversationId: "control-center:new:main",
		}),
		{ petPackId: "new", conversationId: "control-center:new:main" }
	)

	assert.deepEqual(
		rebindTraceDiagnosticsFilters({
			currentFilters: { petPackId: "old", conversationId: "   " },
			petPackId: "new",
			conversationId: "control-center:new:main",
		}),
		{ petPackId: "new", conversationId: "" }
	)

	assert.deepEqual(
		rebindTraceDiagnosticsFilters({
			currentFilters: { petPackId: "", conversationId: "" },
			petPackId: "new",
			conversationId: "control-center:new:main",
		}),
		{ petPackId: "", conversationId: "" }
	)
})

test("formatConnectionStatus formats healthy, probe-warning, unsaved-notice, and error states", async () => {
	const { formatConnectionStatus } = await import("../../apps/control-center/src/hooks/ai/formatters.ts")

	const baseResult = {
		ok: true,
		provider: "openai-compatible",
		baseUrl: "https://api.openai.com/v1",
		model: "gpt-4o-mini",
		elapsedMs: 120,
		reply: "pong",
		modelsProbe: "ok",
		currentModelDiscovered: true,
	}

	assert.equal(
		formatConnectionStatus({ result: baseResult, hasUnsavedConfigChanges: false, hasUnsavedApiKeyDraft: false }),
		"连接正常：openai-compatible · https://api.openai.com/v1 · gpt-4o-mini · 120ms · pong"
	)

	assert.equal(
		formatConnectionStatus({ result: baseResult, hasUnsavedConfigChanges: true, hasUnsavedApiKeyDraft: false }),
		"当前存在未保存修改；本次测试使用已保存配置。 连接正常：openai-compatible · https://api.openai.com/v1 · gpt-4o-mini · 120ms · pong"
	)

	assert.equal(
		formatConnectionStatus({
			result: { ...baseResult, currentModelDiscovered: false },
			hasUnsavedConfigChanges: false,
			hasUnsavedApiKeyDraft: false,
		}),
		"聊天 Provider 可达，但当前保存的聊天 Model 未出现在 /models 返回列表中；请手动确认模型名称或网关映射。"
	)

	assert.equal(
		formatConnectionStatus({
			result: { ...baseResult, modelsProbe: "timed_out", modelsProbeMessage: "AI provider model discovery timed out" },
			hasUnsavedConfigChanges: false,
			hasUnsavedApiKeyDraft: true,
		}),
		"当前存在未保存修改；本次测试使用已保存配置。 聊天 Provider 模型列表探测超时"
	)

	assert.equal(
		formatConnectionStatus({
			result: {
				...baseResult,
				ok: false,
				reply: "",
				message: "AI provider rejected the API key",
			},
			hasUnsavedConfigChanges: false,
			hasUnsavedApiKeyDraft: false,
		}),
		"连接失败：聊天 Provider 拒绝了当前 API Key · openai-compatible · https://api.openai.com/v1 · gpt-4o-mini · 120ms"
	)
})

test("formatImageGenerationHealthStatus and formatModelDiscoveryStatus localize statuses accurately", async () => {
	const {
		formatImageGenerationHealthStatus,
		formatModelDiscoveryStatus,
		createChatModelDiscoveryFromConnectionTest,
		createImageModelDiscoveryFromHealth,
		getImageTransparencyCompatibilityHint,
	} = await import("../../apps/control-center/src/hooks/ai/formatters.ts")

	assert.equal(
		formatImageGenerationHealthStatus({
			ok: true,
			modelsProbe: "ok",
			currentModelDiscovered: false,
			message: "ok",
		}),
		"图片 Provider 可达，但当前保存的图片 Model 未出现在 /models 返回列表中；请手动确认模型名称或网关映射。"
	)

	assert.equal(
		formatImageGenerationHealthStatus({
			ok: false,
			code: "missing_api_key",
			message: "Image generation API key is missing",
		}),
		"图片 Provider 健康检查失败：图片 API Key 未配置"
	)

	assert.equal(
		formatModelDiscoveryStatus("聊天 Provider", {
			ok: true,
			provider: "openai-compatible",
			baseUrl: "https://api.openai.com/v1",
			model: "gpt-4o-mini",
			hasApiKey: true,
			models: ["gpt-4o-mini", "gpt-4.1"],
			code: "ok",
			message: "",
		}),
		"聊天 Provider 已发现 2 个模型。"
	)

	assert.equal(
		formatModelDiscoveryStatus("Vision Provider", {
			ok: false,
			provider: "openai-compatible",
			baseUrl: "https://api.openai.com/v1",
			model: "gpt-4o-mini",
			hasApiKey: true,
			models: [],
			code: "rate_limited",
			message: "",
		}),
		"Vision Provider Provider 已触发限流：请稍后重试。"
	)

	const chatDiscovery = createChatModelDiscoveryFromConnectionTest({
		ok: true,
		provider: " openai-compatible ",
		baseUrl: " https://api.openai.com/v1 ",
		model: " gpt-4o-mini ",
		hasApiKey: true,
		elapsedMs: 50,
		modelsProbe: "unavailable",
		availableModels: [],
	})
	assert.equal(chatDiscovery.ok, true)
	assert.equal(chatDiscovery.code, "provider_reachable_models_unavailable")
	assert.equal(chatDiscovery.provider, "openai-compatible")

	const imageDiscovery = createImageModelDiscoveryFromHealth(
		{ ok: false, modelsProbe: "timed_out", availableModels: [] },
		{ provider: "openai-compatible", baseUrl: "https://img.test/v1", model: "gpt-image-2", hasApiKey: true }
	)
	assert.equal(imageDiscovery.ok, false)
	assert.equal(imageDiscovery.code, "timeout")
	assert.match(imageDiscovery.message, /25000ms/)

	assert.match(getImageTransparencyCompatibilityHint(""), /请输入图片模型/)
	assert.match(getImageTransparencyCompatibilityHint("gpt-image-2"), /不透明纯色背景合同/)
	assert.match(getImageTransparencyCompatibilityHint("gpt-image-1.5"), /background=transparent/)
	assert.match(getImageTransparencyCompatibilityHint("dall-e-3"), /background=white/)
})

test("Hatch Pet Agent config helpers clone budgets and build save requests cleanly", async () => {
	const {
		defaultHatchPetAgentConfig,
		cloneHatchPetAgentConfig,
		buildHatchPetAgentConfigSaveRequest,
	} = await import("../../apps/control-center/src/hooks/ai/formatters.ts")

	const cloned = cloneHatchPetAgentConfig(defaultHatchPetAgentConfig)
	cloned.budgets.maxProviderCalls = 12
	assert.equal(defaultHatchPetAgentConfig.budgets.maxProviderCalls, 64)

	const saveReq = buildHatchPetAgentConfigSaveRequest(cloned)
	assert.deepEqual(saveReq, {
		enabled: false,
		configMode: "follow-chat",
		provider: "openai-compatible",
		baseUrl: "https://api.openai.com/v1",
		model: "gpt-4o-mini",
		requireIdentityReviewBeforeActions: false,
		budgets: {
			maxIdentityRegenerations: 1,
			maxActionAttemptsPerAction: 3,
			maxEvaluationAttemptsPerArtifact: 3,
			maxEvaluatorCalls: 68,
			maxProviderCalls: 12,
			maxElapsedMs: 3600000,
			maxEstimatedCost: null,
		},
	})
})
