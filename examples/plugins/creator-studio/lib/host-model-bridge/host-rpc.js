// Host bridge RPCs for settings, sprite plans and sprite evaluation.

const { callBridge } = require('../bridge-client')

const readHostModelSettings = async () => {
  try {
    const response = await callBridge('/creator/model-settings')
    return response.config || {}
  } catch (_) {
    return {}
  }
}

const requestHatchPetSpritePlan = async ({ runId, userIntent, budgetLedger = null } = {}) => {
  const response = await callBridge('/creator/hatch-pet/plan', {
    runId: String(runId || ''),
    userIntent: String(userIntent || ''),
    ...(budgetLedger ? { budgetLedger } : {})
  })
  if (!response?.result?.proposal) throw new Error('Hatch-pet sprite planner returned no proposal')
  return response.result
}

const requestHatchPetSpriteEvaluation = async ({ runId, scope, board, qa, finalPackageActionId, budgetLedger = null } = {}) => {
  const response = await callBridge('/creator/hatch-pet/evaluate', {
    runId: String(runId || ''),
    scope: String(scope || ''),
    ...(finalPackageActionId ? { finalPackageActionId } : {}),
    board: {
      relativePath: String(board?.relativePath || ''),
      sha256: String(board?.sha256 || ''),
      regions: Array.isArray(board?.regions) ? board.regions : []
    },
    qa: qa && typeof qa === 'object' ? qa : {},
    ...(budgetLedger ? { budgetLedger } : {})
  })
  if (!response?.result?.gate) throw new Error('Hatch-pet sprite evaluator returned no gate')
  return response.result
}

module.exports = {
  requestHatchPetSpriteEvaluation,
  requestHatchPetSpritePlan,
  readHostModelSettings
}
