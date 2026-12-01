const { supportsCanonicalRig } = require('./canonical-support-rig')
const RIG_REPAIR_CODES = new Set([
  'visual-score-style-below-minimum',
  'visual-defect-style-drift',
  'visual-score-crossFrame-below-minimum',
  'visual-defect-cross-frame-inconsistent',
  'visual-score-actionReadability-below-minimum',
  'visual-defect-action-unreadable',
  'jumping-trajectory-missing',
  'visual-defect-jumping-trajectory-missing',
  'body-scale-variance-high'
])

const createActionCandidateRenderer = ({ action, characterClass, generateVideo, generateProvider = generateVideo, generateRig, preparedMotionCandidate = false }) => async (request) => {
  // Approved image poses already define work contact/lift or jump anticipation.
  // Compare one deterministic realization before a merely passing sheet can
  // suppress image-sheet repair. The video route dispatches its model directly.
  const preparedInitial = preparedMotionCandidate && ['running', 'jumping'].includes(action.actionId) &&
    request.attemptKind === 'initial' && request.dispatchIndex === 2
  const qualityRepair = !(preparedMotionCandidate && request.dispatchIndex > 2) && request.attemptKind === 'repair' &&
    Array.isArray(request.failureCodes) && request.failureCodes.some(code => RIG_REPAIR_CODES.has(code))
  const useRig = supportsCanonicalRig({ actionId: action.actionId, characterClass }) && (preparedInitial || qualityRepair)
  return useRig ? generateRig(request) : generateProvider(request)
}
module.exports = { createActionCandidateRenderer }
