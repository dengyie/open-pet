const REPAIRABLE_ACTIONS = new Set(['running-right', 'waving', 'jumping', 'failed', 'waiting', 'running', 'review'])
const REPAIRABLE_DEFECTS = new Set([
  'identity-drift', 'silhouette-inconsistent', 'small-scale-unreadable', 'incomplete-subject',
  'style-drift', 'action-unreadable', 'cross-frame-inconsistent', 'cross-action-inconsistent', 'package-action-conflict'
])

// Only localized, major defects can justify another creative dispatch. A mixed
// global/local failure cannot be repaired safely by guessing which row caused it.
const resolveFinalPackageRepairTargets = ({ evaluation, gate, regions = [] } = {}) => {
  if (gate?.ok !== false || gate?.outcome !== 'repair' || !Array.isArray(evaluation?.defects)) return []
  const allowed = new Set(regions.filter(region => region?.role === 'final-action-sequence').map(region => region.regionId))
  const targets = new Map()
  for (const defect of evaluation.defects) {
    if (defect?.severity === 'blocking' || defect?.code === 'board-unreadable') return []
    if (defect?.severity !== 'major') continue
    if (!allowed.has(defect.regionId) || !String(defect.regionId).startsWith('sequence-') || !REPAIRABLE_DEFECTS.has(defect.code)) return []
    const visibleActionId = defect.regionId.slice('sequence-'.length)
    const actionId = visibleActionId === 'running-left' ? 'running-right' : visibleActionId
    if (!REPAIRABLE_ACTIONS.has(actionId)) return []
    const codes = targets.get(actionId) || new Set()
    codes.add(`visual-defect-${defect.code}`)
    targets.set(actionId, codes)
  }
  return [...targets].map(([actionId, codes]) => ({ actionId, failureCodes: [...codes] }))
}

module.exports = { resolveFinalPackageRepairTargets }
