export type ImageProviderPreset = {
  id: string
  title: string
  description: string
  baseUrl: string
  model?: string
  timeoutMs: number
  maxConcurrentJobs: number
}

export type ChatProviderPreset = {
  id: string
  title: string
  description: string
  baseUrl: string
  model?: string
}

export type ProviderFamily =
  | 'openai'
  | 'openrouter'
  | 'together'
  | 'lm-studio'
  | 'vllm'
  | 'local-gateway'
  | 'generic-openai-compatible'

export const getProviderHostSummary = (value: string) => {
  try {
    const parsed = new URL(String(value || '').trim())
    return parsed.host || parsed.href
  } catch (_) {
    return String(value || '').trim() || '未设置'
  }
}

export const imageProviderPresets: readonly ImageProviderPreset[] = [
  {
    id: 'openai',
    title: 'OpenAI 官方',
    description: '官方图片 endpoint 模板；保存后请用健康检查确认当前账号和模型权限。',
    baseUrl: 'https://api.openai.com/v1',
    model: 'gpt-image-2',
    timeoutMs: 120000,
    maxConcurrentJobs: 1
  },
  {
    id: 'together',
    title: 'Together',
    description: '常见云端图片 endpoint 模板；未包含当前 OpenPet smoke 证据，请按 Together 已开通模型调整并健康检查。',
    baseUrl: 'https://api.together.xyz/v1',
    timeoutMs: 120000,
    maxConcurrentJobs: 1
  },
  {
    id: 'openrouter',
    title: 'OpenRouter',
    description: '常见云端图片 endpoint 模板；未包含当前 OpenPet smoke 证据，请按 OpenRouter 实际可用模型调整并健康检查。',
    baseUrl: 'https://openrouter.ai/api/v1',
    timeoutMs: 120000,
    maxConcurrentJobs: 1
  },
  {
    id: 'local-openai-compatible',
    title: '本地/代理 OpenAI-compatible',
    description: '本机、反代或局域网 endpoint 模板；保存后请用健康检查确认实际 /models 和图片接口。',
    baseUrl: 'http://127.0.0.1:8317/v1',
    model: 'gpt-image-2',
    timeoutMs: 120000,
    maxConcurrentJobs: 1
  },
  {
    id: 'openpet-8317-gateway',
    title: 'OpenPet 8317 网关',
    description: '当前开发网关已有归档 Creator Studio smoke：gpt-image-2 路径可跑通；仍不代表图片质量批准。',
    baseUrl: 'http://127.0.0.1:8317/v1',
    model: 'gpt-image-2',
    timeoutMs: 120000,
    maxConcurrentJobs: 1
  }
] as const

export const chatProviderPresets: readonly ChatProviderPreset[] = [
  {
    id: 'openai',
    title: 'OpenAI 官方',
    description: '官方聊天 endpoint 模板；保存后请测试当前账号、模型和网关可达性。',
    baseUrl: 'https://api.openai.com/v1',
    model: 'gpt-4o-mini'
  },
  {
    id: 'lm-studio',
    title: 'LM Studio',
    description: '本地 endpoint 模板；未包含当前 OpenPet smoke 证据，请按已加载模型调整并测试。',
    baseUrl: 'http://127.0.0.1:1234/v1'
  },
  {
    id: 'vllm',
    title: 'vLLM',
    description: '自托管 endpoint 模板；未包含当前 OpenPet smoke 证据，请按部署模型调整并测试。',
    baseUrl: 'http://127.0.0.1:8000/v1'
  },
  {
    id: 'openrouter',
    title: 'OpenRouter',
    description: '常见云端聚合 endpoint 模板；未包含当前 OpenPet smoke 证据，请按路由模型调整并测试。',
    baseUrl: 'https://openrouter.ai/api/v1'
  },
  {
    id: 'together',
    title: 'Together',
    description: '常见云端推理 endpoint 模板；未包含当前 OpenPet smoke 证据，请按 Together 模型列表调整并测试。',
    baseUrl: 'https://api.together.xyz/v1'
  },
  {
    id: 'local-openai-compatible',
    title: '本地/代理 OpenAI-compatible',
    description: '本机、反代或局域网 endpoint 模板；保存后请测试实际 /models 和聊天接口。',
    baseUrl: 'http://127.0.0.1:8317/v1',
    model: 'gpt-4o-mini'
  },
  {
    id: 'openpet-8317-gateway',
    title: 'OpenPet 8317 网关',
    description: '当前开发网关已有归档 AI smoke：/models 发现 gpt-5.5，聊天可达；只填草稿不覆盖密钥。',
    baseUrl: 'http://127.0.0.1:8317/v1',
    model: 'gpt-5.5'
  }
] as const

const quickChatProviderPresetIds = new Set(['lm-studio', 'openrouter', 'together'])
export const quickChatProviderPresets = chatProviderPresets.filter((preset) => quickChatProviderPresetIds.has(preset.id))
export const detailedChatProviderPresets = chatProviderPresets.filter((preset) => !quickChatProviderPresetIds.has(preset.id))

export const detectProviderFamily = (baseUrl: string): ProviderFamily => {
  const normalized = String(baseUrl || '').trim().toLowerCase()
  if (normalized.includes('api.openai.com')) return 'openai'
  if (normalized.includes('openrouter.ai')) return 'openrouter'
  if (normalized.includes('api.together.xyz')) return 'together'
  if (normalized.includes('127.0.0.1:1234') || normalized.includes('localhost:1234')) return 'lm-studio'
  if (normalized.includes('127.0.0.1:8000') || normalized.includes('localhost:8000')) return 'vllm'
  if (normalized.includes('127.0.0.1:8317') || normalized.includes('localhost:8317')) return 'local-gateway'
  return 'generic-openai-compatible'
}

export const describeImageModelCompatibility = (baseUrl: string, model: string) => {
  const normalizedModel = String(model || '').trim()
  const normalizedModelId = normalizedModel.toLowerCase()
  const providerFamily = detectProviderFamily(baseUrl)
  if (!normalizedModel) {
    return {
      title: '图片模型兼容提示',
      summary: '填写图片 Model 后，这里会显示背景生成与本地去背兼容策略。'
    }
  }
  if (normalizedModelId === 'gpt-image-2') {
    const familyPrefix = providerFamily === 'openai'
      ? 'OpenAI 官方'
      : providerFamily === 'local-gateway'
        ? '当前本地/代理网关'
        : '当前 Provider'
    return {
      title: `${normalizedModel} 不透明去背模式`,
      summary: `${familyPrefix} 使用 ${normalizedModel} 时，Creator Studio 不会强制发送 background 参数；提示词要求不透明纯色背景，生成后由本地去背流程产出透明素材。`
    }
  }
  if (normalizedModelId === 'gpt-image-1' || normalizedModelId === 'gpt-image-1.5') {
    return {
      title: `${normalizedModel} 直接透明模式`,
      summary: '该模型已注册直接透明输出能力；Creator Studio 会发送 background=transparent 和 b64_json。'
    }
  }
  if (providerFamily === 'openrouter') {
    return {
      title: `${normalizedModel} OpenRouter 图片兼容模式`,
      summary: '当前 OpenRouter 路由中的未注册模型使用保守背景合同：OpenPet 会发送 background=white 和 b64_json，要求不透明纯色背景，并在生成后执行本地去背。'
    }
  }
  if (providerFamily === 'together') {
    return {
      title: `${normalizedModel} Together 图片兼容模式`,
      summary: '未注册模型使用保守背景合同：OpenPet 会发送 background=white 和 b64_json，要求不透明纯色背景，并在生成后执行本地去背。'
    }
  }
  if (providerFamily === 'local-gateway' || providerFamily === 'lm-studio' || providerFamily === 'vllm') {
    return {
      title: `${normalizedModel} 本地网关图片兼容模式`,
      summary: '未注册模型使用保守背景合同：OpenPet 会发送 background=white 和 b64_json，要求不透明纯色背景，并在生成后执行本地去背。'
    }
  }
  return {
    title: `${normalizedModel} OpenAI-compatible 不透明去背模式`,
    summary: '未注册模型使用保守背景合同：Creator Studio 会发送 background=white 和 b64_json，要求不透明纯色背景，并在生成后执行本地去背。'
  }
}

export const describeChatModelCompatibility = (baseUrl: string, model: string) => {
  const normalizedModel = String(model || '').trim()
  const providerFamily = detectProviderFamily(baseUrl)
  if (!normalizedModel) {
    return {
      title: '聊天模型兼容提示',
      summary: '填写聊天 Model 后，这里会显示当前 OpenAI-compatible 聊天接口的兼容提示。'
    }
  }
  if (normalizedModel === 'gpt-4o-mini') {
    const familyPrefix = providerFamily === 'openai' ? 'OpenAI 官方' : '当前 Provider'
    return {
      title: `${normalizedModel} OpenAI 官方兼容模式`,
      summary: `${familyPrefix} 下默认按 OpenAI chat/completions 兼容请求发送，适合作为基础联通性测试模型。`
    }
  }
  if (providerFamily === 'openrouter') {
    return {
      title: `${normalizedModel} OpenRouter 聊天兼容模式`,
      summary: 'OpenPet 会按 OpenAI-compatible chat/completions 请求发送消息；请确认当前 OpenRouter 路由已映射到该聊天模型，并检查额外 provider 选项是否仍需在网关侧配置。'
    }
  }
  if (providerFamily === 'together') {
    return {
      title: `${normalizedModel} Together 聊天兼容模式`,
      summary: 'OpenPet 会按 OpenAI-compatible chat/completions 请求发送消息；请确认 Together 当前模型支持标准消息字段和返回结构。'
    }
  }
  if (providerFamily === 'lm-studio') {
    return {
      title: `${normalizedModel} LM Studio 聊天兼容模式`,
      summary: 'OpenPet 会按本地 OpenAI-compatible chat/completions 请求发送消息；请先在 LM Studio 打开本地服务并确认当前模型已加载。'
    }
  }
  if (providerFamily === 'vllm') {
    return {
      title: `${normalizedModel} vLLM 聊天兼容模式`,
      summary: 'OpenPet 会按 OpenAI-compatible chat/completions 请求发送消息；请确认当前 vLLM 服务已暴露对应模型并兼容标准消息字段。'
    }
  }
  if (providerFamily === 'local-gateway') {
    return {
      title: `${normalizedModel} 本地网关聊天兼容模式`,
      summary: 'OpenPet 会按 OpenAI-compatible chat/completions 请求发送消息；请确认当前本地或代理网关已把该模型名正确路由到后端提供者。'
    }
  }
  return {
    title: `${normalizedModel} OpenAI-compatible 聊天模式`,
    summary: 'OpenPet 会按 OpenAI-compatible chat/completions 方式发送 system/user 消息、可选 tools 和 JSON body；请确认当前网关对该模型的字段兼容性。'
  }
}
