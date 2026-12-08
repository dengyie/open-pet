import {
  FALLBACK_PERSONA,
  buildPersonaGenerationMessages,
  compilePersonaPrompt,
  compileSystemPrompt,
  mergePersona,
  normalizePersonaOverride,
  normalizeString,
  parsePersonaDraft,
  readImageAsDataUrl,
  resolveContainedExistingPath
} from './prompt-compiler.js'
import { sanitizeDiagnosticText } from './bubble-formatter.js'

const summarizePersonaFields = (persona = {}) => {
  const normalized = normalizePersonaOverride(persona)
  const fields = Object.keys(normalized).sort()
  return {
    fieldCount: fields.length,
    fields: fields.join(',')
  }
}

const buildPersonaLogDetails = ({
  petPackId,
  manifest,
  packPersona,
  overridePersona,
  effectivePersona,
  personaHash,
  extras = {}
}) => {
  const packSummary = summarizePersonaFields(packPersona)
  const overrideSummary = summarizePersonaFields(overridePersona)
  const effectiveSummary = summarizePersonaFields(effectivePersona)
  return {
    petPackId,
    petPackDisplayName: normalizeString(manifest?.displayName) || petPackId,
    packPersonaName: normalizeString(packPersona?.name) || FALLBACK_PERSONA.name,
    effectivePersonaName: normalizeString(effectivePersona?.name) || normalizeString(packPersona?.name) || FALLBACK_PERSONA.name,
    personaHash: normalizeString(personaHash),
    packPersonaFieldCount: packSummary.fieldCount,
    overrideFieldCount: overrideSummary.fieldCount,
    overrideFields: overrideSummary.fields,
    effectivePersonaFieldCount: effectiveSummary.fieldCount,
    ...extras
  }
}

const buildPersonaGenerationRequest = ({ instruction, profile, referenceImage }) => {
  const messages = buildPersonaGenerationMessages({ instruction, profile })
  if (!referenceImage) {
    return {
      messages,
      usesVisionConfig: false,
      referenceImageSummary: null
    }
  }
  return {
    messages: [
      messages[0],
      {
        role: 'user',
        content: [
          {
            type: 'text',
            text: messages[1].content
          },
          {
            type: 'image_url',
            image_url: {
              url: referenceImage.dataUrl
            }
          }
        ]
      }
    ],
    usesVisionConfig: true,
    referenceImageSummary: {
      source: referenceImage.source,
      fileName: referenceImage.fileName,
      relativePath: referenceImage.relativePath,
      mimeType: referenceImage.mimeType,
      byteLength: referenceImage.byteLength
    }
  }
}

const createPersonaService = ({
  aiService,
  aiTalkStore,
  resolveActivePack,
  recordLog,
  hashText
}) => {
  const resolvePersonaDraftReferenceImage = () => {
    const { pack, manifest } = resolveActivePack()
    const rootPath = normalizeString(pack?.rootPath)
    const spritePath = normalizeString(manifest?.spritesheetPath)
    const containedPath = resolveContainedExistingPath(rootPath, spritePath)
    if (!containedPath) return null
    const image = readImageAsDataUrl(containedPath)
    if (!image) return null
    return {
      ...image,
      source: 'spritesheet',
      relativePath: spritePath
    }
  }

  const resolvePersona = (manifest, petPackId) => {
    const override = typeof aiTalkStore.getPersonaOverride === 'function'
      ? aiTalkStore.getPersonaOverride(petPackId)
      : {}
    const persona = mergePersona(manifest.persona, override)
    const systemPrompt = compilePersonaPrompt(persona)
    return { persona, systemPrompt, personaHash: hashText(systemPrompt) }
  }

  const getPersonaProfile = () => {
    const config = typeof aiService.getConfig === 'function' ? aiService.getConfig() : {}
    const { manifest, petPackId } = resolveActivePack()
    const packPersona = mergePersona(manifest.persona, {})
    const overridePersona = typeof aiTalkStore.getPersonaOverride === 'function'
      ? aiTalkStore.getPersonaOverride(petPackId)
      : {}
    const { persona, systemPrompt, personaHash } = resolvePersona(manifest, petPackId)
    const profile = {
      petPackId,
      petPackDisplayName: normalizeString(manifest.displayName) || petPackId,
      packPersona,
      overridePersona,
      effectivePersona: persona,
      compiledPersonaPrompt: compilePersonaPrompt(persona),
      compiledSystemPrompt: compileSystemPrompt({ personaPrompt: systemPrompt, globalPrompt: config.systemPrompt })
    }
    recordLog({
      level: 'info',
      event: 'ai-talk.persona.profile.loaded',
      message: 'AI talk persona profile loaded',
      details: buildPersonaLogDetails({
        petPackId,
        manifest,
        packPersona,
        overridePersona,
        effectivePersona: persona,
        personaHash,
        extras: {
          hasGlobalSystemPrompt: Boolean(normalizeString(config.systemPrompt))
        }
      })
    })
    return profile
  }

  const savePersonaOverride = (override = {}) => {
    const { manifest, petPackId } = resolveActivePack()
    if (typeof aiTalkStore.savePersonaOverride !== 'function') {
      throw new Error('AI talk persona overrides are not available')
    }
    const savedOverride = aiTalkStore.savePersonaOverride(petPackId, override)
    const packPersona = mergePersona(manifest.persona, {})
    const effectivePersona = mergePersona(packPersona, savedOverride)
    const personaHash = hashText(compilePersonaPrompt(effectivePersona))
    const event = Object.keys(savedOverride).length
      ? 'ai-talk.persona.override.saved'
      : 'ai-talk.persona.override.cleared'
    recordLog({
      level: 'info',
      event,
      message: Object.keys(savedOverride).length
        ? 'AI talk persona override saved'
        : 'AI talk persona override cleared',
      details: buildPersonaLogDetails({
        petPackId,
        manifest,
        packPersona,
        overridePersona: savedOverride,
        effectivePersona,
        personaHash
      })
    })
    return getPersonaProfile()
  }

  const generatePersonaDraft = async ({ instruction = '' } = {}) => {
    const profile = getPersonaProfile()
    const instructionText = normalizeString(instruction).slice(0, 2000)
    const referenceImage = resolvePersonaDraftReferenceImage()
    const generationRequest = buildPersonaGenerationRequest({
      instruction: instructionText,
      profile,
      referenceImage
    })
    const refExtras = {
      instructionChars: instructionText.length,
      usesVisionConfig: generationRequest.usesVisionConfig,
      referenceImageSource: normalizeString(generationRequest.referenceImageSummary?.source),
      referenceImageMimeType: normalizeString(generationRequest.referenceImageSummary?.mimeType),
      referenceImageBytes: Number(generationRequest.referenceImageSummary?.byteLength) || 0
    }
    recordLog({
      level: 'info',
      event: 'ai-talk.persona.draft.started',
      message: 'AI talk persona draft generation started',
      details: buildPersonaLogDetails({
        petPackId: profile.petPackId,
        manifest: { displayName: profile.petPackDisplayName },
        packPersona: profile.packPersona,
        overridePersona: profile.overridePersona,
        effectivePersona: profile.effectivePersona,
        personaHash: hashText(profile.compiledPersonaPrompt),
        extras: refExtras
      })
    })
    try {
      const completionMethod = generationRequest.usesVisionConfig
        ? aiService.completeVision
        : aiService.complete
      if (typeof completionMethod !== 'function') {
        throw new Error(generationRequest.usesVisionConfig
          ? 'Vision completion is not available'
          : 'AI completion is not available')
      }
      const result = await completionMethod({
        messages: generationRequest.messages,
        tools: [],
        requestId: `persona-${Date.now().toString(36)}`
      })
      const draftPersona = parsePersonaDraft(result.reply)
      if (!Object.keys(draftPersona).length) {
        throw new Error('AI provider did not return a valid persona draft')
      }
      const effectivePersona = mergePersona(profile.packPersona, draftPersona)
      const compiledPersonaPrompt = compilePersonaPrompt(effectivePersona)
      recordLog({
        level: 'info',
        event: 'ai-talk.persona.draft.completed',
        message: 'AI talk persona draft generation completed',
        details: buildPersonaLogDetails({
          petPackId: profile.petPackId,
          manifest: { displayName: profile.petPackDisplayName },
          packPersona: profile.packPersona,
          overridePersona: draftPersona,
          effectivePersona,
          personaHash: hashText(compiledPersonaPrompt),
          extras: refExtras
        })
      })
      return {
        petPackId: profile.petPackId,
        petPackDisplayName: profile.petPackDisplayName,
        draftPersona,
        compiledPersonaPrompt
      }
    } catch (error) {
      recordLog({
        level: 'warn',
        event: 'ai-talk.persona.draft.failed',
        message: 'AI talk persona draft generation failed',
        details: buildPersonaLogDetails({
          petPackId: profile.petPackId,
          manifest: { displayName: profile.petPackDisplayName },
          packPersona: profile.packPersona,
          overridePersona: profile.overridePersona,
          effectivePersona: profile.effectivePersona,
          personaHash: hashText(profile.compiledPersonaPrompt),
          extras: {
            ...refExtras,
            errorName: sanitizeDiagnosticText(error?.name || 'Error'),
            errorMessage: sanitizeDiagnosticText(error?.message)
          }
        })
      })
      throw error
    }
  }

  return {
    resolvePersona,
    getPersonaProfile,
    savePersonaOverride,
    generatePersonaDraft
  }
}

export {
  createPersonaService
}
