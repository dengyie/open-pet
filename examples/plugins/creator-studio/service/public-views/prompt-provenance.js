// Prompt provenance, compiler metadata, and developer prompt sanitization helpers.
const {
  createPublicText,
  createPublicLogValue
} = require('../studio-public-text')

const createPublicPromptPreview = ({ dataDir, promptPreview = {} }) => {
  const text = createPublicText({ dataDir, value: promptPreview.text || '' })
  return {
    text,
    truncated: Boolean(promptPreview.truncated),
    maxLength: Number(promptPreview.maxLength || text.length)
  }
}

const createPublicPromptCompiler = ({ dataDir, promptCompiler = {} }) => {
  if (!promptCompiler || typeof promptCompiler !== 'object' || Object.keys(promptCompiler).length === 0) return undefined
  return {
    version: Number(promptCompiler.promptCompilerVersion || promptCompiler.version || 0),
    taskType: createPublicText({ dataDir, value: promptCompiler.taskType || '' }),
    stage: createPublicText({ dataDir, value: promptCompiler.stage || '' }),
    width: Math.max(0, Number(promptCompiler.width) || 0),
    height: Math.max(0, Number(promptCompiler.height) || 0),
    aspectRatio: createPublicText({ dataDir, value: promptCompiler.aspectRatio || '' }),
    referenceImageCount: Math.max(0, Number(promptCompiler.referenceImageCount) || 0),
    requestedOutputCount: Math.max(0, Number(promptCompiler.requestedOutputCount) || 0),
    promptSafety: createPublicText({ dataDir, value: promptCompiler.promptSafety || '' })
  }
}

const createPublicPromptBuilder = ({ dataDir, promptBuilder = {} }) => {
  const sections = Array.isArray(promptBuilder.sections)
    ? promptBuilder.sections.map((section) => createPublicText({ dataDir, value: section }))
    : []
  const warnings = Array.isArray(promptBuilder.warnings)
    ? promptBuilder.warnings.map((warning) => createPublicText({ dataDir, value: warning }))
    : []
  return {
    version: Number(promptBuilder.version || promptBuilder.promptBuilderVersion || 0),
    mode: createPublicText({ dataDir, value: promptBuilder.mode || '' }),
    actionId: createPublicText({ dataDir, value: promptBuilder.actionId || '' }),
    sections,
    warnings,
    ...(promptBuilder.promptCompiler
      ? { promptCompiler: createPublicPromptCompiler({ dataDir, promptCompiler: promptBuilder.promptCompiler }) }
      : {}),
    promptPreview: createPublicPromptPreview({ dataDir, promptPreview: promptBuilder.promptPreview })
  }
}

const createPublicModelSnapshot = ({ dataDir, modelSnapshot = {} }) => {
  if (!modelSnapshot || typeof modelSnapshot !== 'object') return undefined
  return createPublicLogValue({ dataDir, value: modelSnapshot })
}

const createPublicConditioning = ({ dataDir, conditioning = {} }) => {
  if (!conditioning || typeof conditioning !== 'object' || Object.keys(conditioning).length === 0) return undefined
  return {
    mode: createPublicText({ dataDir, value: conditioning.mode || '' }),
    endpoint: createPublicText({ dataDir, value: conditioning.endpoint || '' }),
    referenceImageCount: Number(conditioning.referenceImageCount) || 0,
    multipartImageField: createPublicText({ dataDir, value: conditioning.multipartImageField || '' }),
    requestedOutputCount: Number(conditioning.requestedOutputCount) || 0,
    requestedTransparent: Boolean(conditioning.requestedTransparent),
    size: createPublicText({ dataDir, value: conditioning.size || '' }),
    quality: createPublicText({ dataDir, value: conditioning.quality || '' }),
    model: createPublicText({ dataDir, value: conditioning.model || '' }),
    ...(conditioning.promptCompiler
      ? { promptCompiler: createPublicPromptCompiler({ dataDir, promptCompiler: conditioning.promptCompiler }) }
      : {})
  }
}

const createDeveloperPrompt = ({ dataDir, run }) => {
  const generatedImage = run.artifacts?.generatedImage || null
  const promptBuilder = generatedImage?.promptBuilder || null
  if (!promptBuilder) {
    return {
      available: false,
      source: 'host-model-bridge',
      message: 'Prompt provenance appears after a host-generated run completes.'
    }
  }
  return {
    available: true,
    source: 'host-model-bridge',
    modelSnapshot: createPublicModelSnapshot({ dataDir, modelSnapshot: generatedImage.modelSnapshot || run.modelSnapshot }),
    conditioning: createPublicConditioning({ dataDir, conditioning: generatedImage.conditioning || {} }),
    promptBuilder: createPublicPromptBuilder({ dataDir, promptBuilder }),
    promptPreview: createPublicPromptPreview({ dataDir, promptPreview: promptBuilder.promptPreview || {} })
  }
}

const createPromptProvenance = ({ dataDir, run, developerMode = false }) => {
  const generatedImage = run?.artifacts?.generatedImage
  const promptBuilder = generatedImage?.promptBuilder
  const snapshot = generatedImage?.modelSnapshot || run?.modelSnapshot || {}
  if (!promptBuilder && !snapshot?.model && !generatedImage?.model) return null
  const promptPreview = promptBuilder?.promptPreview
  const promptPreviewText = typeof promptPreview === 'string'
    ? promptPreview
    : String(promptPreview?.text || '')
  const promptProvenance = {
    backend: String(snapshot.backend || generatedImage?.backend || run?.backend || run?.input?.backend || ''),
    provider: String(snapshot.provider || ''),
    model: String(snapshot.model || generatedImage?.model || ''),
    baseUrlHost: String(snapshot.baseUrlHost || ''),
    mode: String(promptBuilder?.mode || ''),
    actionId: String(promptBuilder?.actionId || ''),
    sections: Array.isArray(promptBuilder?.sections) ? promptBuilder.sections.map((section) => String(section || '')).filter(Boolean) : [],
    warnings: Array.isArray(promptBuilder?.warnings) ? promptBuilder.warnings.map((warning) => String(warning || '')).filter(Boolean) : [],
    ...(promptBuilder?.promptCompiler
      ? {
          promptCompiler: {
            version: Number(promptBuilder.promptCompiler.promptCompilerVersion || promptBuilder.promptCompiler.version || 0),
            taskType: String(promptBuilder.promptCompiler.taskType || ''),
            stage: String(promptBuilder.promptCompiler.stage || ''),
            width: Number(promptBuilder.promptCompiler.width) || 0,
            height: Number(promptBuilder.promptCompiler.height) || 0,
            aspectRatio: String(promptBuilder.promptCompiler.aspectRatio || ''),
            referenceImageCount: Math.max(0, Number(promptBuilder.promptCompiler.referenceImageCount) || 0),
            requestedOutputCount: Math.max(0, Number(promptBuilder.promptCompiler.requestedOutputCount) || 0),
            promptSafety: String(promptBuilder.promptCompiler.promptSafety || '')
          }
        }
      : {})
  }
  if (developerMode && promptPreviewText) {
    promptProvenance.promptPreview = promptPreviewText.slice(0, 6000)
  }
  return promptProvenance
}

module.exports = {
  createDeveloperPrompt,
  createPromptProvenance
}
