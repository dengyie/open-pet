// Workflow operation with explicit service dependencies.
const { normalizeSingleActionContract } = require('../../../../../examples/plugins/creator-studio/lib/single-action-contract')
const createGenerateExistingAction = dependencies => {
  const { EDITABLE_TARGET_ID, EDITABLE_TARGET_NAME, EDITABLE_TARGET_TYPE, createExistingActionTask, createUnsupportedReferenceImageResult, createWorkflowResult, creatorReferenceService, inspectApprovedReferenceForDefaultPath, inspectBoundReferenceForDefaultPath, normalizeText, runExclusively, runWorkflow } = dependencies
  return async ({ actionName, motionPrompt, referenceImageToken = '', actionContract, jobId, signal }) => {
    const normalizedActionName = normalizeText(actionName)
    const normalizedMotionPrompt = normalizeText(motionPrompt)
    const normalizedReferenceImageToken = normalizeText(referenceImageToken)
    if (!normalizedActionName) {
      return createWorkflowResult({
        state: 'missing-input',
        code: 'missing_action_name',
        message: '请先输入动作名称'
      })
    }
    if (!normalizedMotionPrompt) {
      return createWorkflowResult({
        state: 'missing-input',
        code: 'missing_motion_prompt',
        message: '请先输入动作描述'
      })
    }

    let contract = null
    if (actionContract !== undefined && actionContract !== null) {
      try {
        contract = normalizeSingleActionContract(actionContract)
      } catch (error) {
        return createWorkflowResult({ state: 'missing-input', code: 'invalid_action_contract', message: error.message })
      }
    }
    return runExclusively({
      mode: 'single-action', jobId, signal,
      message: `正在生成动作 ${normalizedActionName}`
    }, async () => {
      let reference = null
      if (normalizedReferenceImageToken) {
        try {
          const inspection = await inspectApprovedReferenceForDefaultPath(normalizedReferenceImageToken)
          if (inspection && inspection.defaultPathEligible === false) {
            return createUnsupportedReferenceImageResult(inspection.message)
          }
          const bound = await creatorReferenceService.bindReference({
            targetType: EDITABLE_TARGET_TYPE,
            targetId: EDITABLE_TARGET_ID,
            referenceToken: normalizedReferenceImageToken
          })
          reference = bound.reference
        } catch (error) {
          return createWorkflowResult({
            state: 'missing-input',
            code: 'invalid_reference_image',
            message: error?.message || '参考图片不可用'
          })
        }
      } else {
        reference = creatorReferenceService.getReference({
          targetType: EDITABLE_TARGET_TYPE,
          targetId: EDITABLE_TARGET_ID
        })
        if (reference) {
          const inspection = await inspectBoundReferenceForDefaultPath({
            targetType: EDITABLE_TARGET_TYPE,
            targetId: EDITABLE_TARGET_ID
          })
          if (inspection && inspection.defaultPathEligible === false) {
            return createUnsupportedReferenceImageResult(inspection.message)
          }
        }
      }

      if (!reference) {
        return createWorkflowResult({
          state: 'missing-input',
          code: 'missing_reference_image',
          message: '当前可编辑角色还没有绑定参考图片，请先完成一次参考图绑定'
        })
      }

      return runWorkflow({
        mode: 'single-action', jobId, signal,
        task: createExistingActionTask({ actionName: normalizedActionName, motionPrompt: normalizedMotionPrompt, actionContract: contract }),
        payload: {
          petName: EDITABLE_TARGET_NAME,
          petId: EDITABLE_TARGET_ID,
          prompt: normalizedMotionPrompt,
          originalPrompt: normalizedMotionPrompt
        },
        referenceTarget: {
          targetType: EDITABLE_TARGET_TYPE,
          targetId: EDITABLE_TARGET_ID
        },
        isFullPet: false
      })
    })
  }
}

module.exports = { createGenerateExistingAction }
