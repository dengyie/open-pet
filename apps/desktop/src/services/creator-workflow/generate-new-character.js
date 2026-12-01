// Workflow operation with explicit service dependencies.
const createGenerateNewCharacter = dependencies => {
  const { createFullPetTask, createUnsupportedReferenceImageResult, createWorkflowResult, creatorReferenceService, inspectApprovedReferenceForDefaultPath, normalizeText, runExclusively, runWorkflow, createPetId } = dependencies
  return async ({ characterName, stylePrompt = '', referenceImageToken, jobId, signal }) => {
    const normalizedCharacterName = normalizeText(characterName)
    const normalizedReferenceImageToken = normalizeText(referenceImageToken)
    if (!normalizedCharacterName) {
      return createWorkflowResult({
        state: 'missing-input',
        code: 'missing_character_name',
        message: '请先输入角色名称'
      })
    }
    if (!normalizedReferenceImageToken) {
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
      return runWorkflow({
        mode: 'full-pet', jobId, signal,
        task: createFullPetTask({ characterName: normalizedCharacterName, stylePrompt }),
        payload: {
          petName: normalizedCharacterName,
          petId,
          prompt: normalizeText(stylePrompt) || 'Preserve the selected reference as one reusable full-body animated character.',
          originalPrompt: normalizeText(stylePrompt) || 'Preserve the selected reference as one reusable full-body animated character.'
        },
        referenceTarget: {
          targetType: 'pet-pack',
          targetId: petId
        },
        prepareReference: () => creatorReferenceService.bindReference({
          targetType: 'pet-pack',
          targetId: petId,
          referenceToken: normalizedReferenceImageToken
        }),
        isFullPet: true
      })
    })
  }
}

module.exports = { createGenerateNewCharacter }
