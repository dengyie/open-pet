// Workflow operation with explicit service dependencies.
const {
  CREATOR_CREATION_MODES,
  CREATOR_DECOMPOSE_BACKENDS,
  RIG_CREATION_MODES
} = require('./values')

const createGenerateNewCharacter = dependencies => {
  const { createFullPetTask, createUnsupportedReferenceImageResult, createWorkflowResult, creatorReferenceService, inspectApprovedReferenceForDefaultPath, normalizeText, runExclusively, runWorkflow, createPetId } = dependencies
  return async ({ characterName, stylePrompt = '', referenceImageToken, creationMode, decomposeBackend, jobId, signal }) => {
    const normalizedCharacterName = normalizeText(characterName)
    const normalizedReferenceImageToken = normalizeText(referenceImageToken)
    const normalizedCreationMode = normalizeText(creationMode)
    const normalizedDecomposeBackend = normalizeText(decomposeBackend)
    if (normalizedCreationMode && !CREATOR_CREATION_MODES.has(normalizedCreationMode)) {
      return createWorkflowResult({
        state: 'missing-input',
        code: 'invalid_creation_mode',
        message: `不支持的创作模式: ${normalizedCreationMode}`
      })
    }
    if (normalizedDecomposeBackend && !CREATOR_DECOMPOSE_BACKENDS.has(normalizedDecomposeBackend)) {
      return createWorkflowResult({
        state: 'missing-input',
        code: 'invalid_decompose_backend',
        message: `不支持的拆层后端: ${normalizedDecomposeBackend}`
      })
    }
    const allowFixtureWithoutReference = RIG_CREATION_MODES.has(normalizedCreationMode) && normalizedDecomposeBackend === 'fixture'
    if (!normalizedCharacterName) {
      return createWorkflowResult({
        state: 'missing-input',
        code: 'missing_character_name',
        message: '请先输入角色名称'
      })
    }
    if (!normalizedReferenceImageToken && !allowFixtureWithoutReference) {
      return createWorkflowResult({
        state: 'missing-input',
        code: 'missing_reference_image',
        message: '请先选择参考图片'
      })
    }
    const petId = createPetId()
    return runExclusively({
      mode: 'full-pet', jobId, signal,
      message: `正在生成角色 ${normalizedCharacterName}`
    }, async () => {
      if (normalizedReferenceImageToken) {
        try {
          const inspection = await inspectApprovedReferenceForDefaultPath(normalizedReferenceImageToken)
          if (inspection && inspection.defaultPathEligible === false) {
            return createUnsupportedReferenceImageResult(inspection.message)
          }
        } catch (error) {
          return createWorkflowResult({
            state: 'missing-input',
            code: 'invalid_reference_image',
            message: error?.message || '参考图片不可用'
          })
        }
      }
      return runWorkflow({
        mode: 'full-pet', jobId, signal,
        creationMode: normalizedCreationMode,
        decomposeBackend: normalizedDecomposeBackend,
        task: createFullPetTask({
          characterName: normalizedCharacterName,
          stylePrompt,
          creationMode: normalizedCreationMode || undefined,
          decomposeBackend: normalizedDecomposeBackend || undefined
        }),
        payload: {
          petName: normalizedCharacterName,
          petId,
          ...(normalizedCreationMode ? { creationMode: normalizedCreationMode } : {}),
          ...(normalizedDecomposeBackend ? { decomposeBackend: normalizedDecomposeBackend } : {}),
          prompt: normalizeText(stylePrompt) || 'Preserve the selected reference as one reusable full-body animated character.',
          originalPrompt: normalizeText(stylePrompt) || 'Preserve the selected reference as one reusable full-body animated character.'
        },
        referenceTarget: {
          targetType: 'pet-pack',
          targetId: petId
        },
        prepareReference: normalizedReferenceImageToken
          ? () => creatorReferenceService.bindReference({
              targetType: 'pet-pack',
              targetId: petId,
              referenceToken: normalizedReferenceImageToken
            })
          : null,
        isFullPet: true
      })
    })
  }
}

module.exports = { createGenerateNewCharacter }
