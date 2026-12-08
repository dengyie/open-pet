// Action-frame QA loading, review-gate evaluation, and public action-review mapper.
const { assertRunActionFrameQaPassed } = require('../../lib/action-frame-qa')
const { createPlaybackDiagnostics } = require('../../lib/action-frame-playback')
const {
  readJsonArtifact,
  toDataRelativePath
} = require('../studio-http-helpers')
const {
  createPublicText,
  createPublicLogValue,
  createPublicTextList
} = require('../studio-public-text')

const readActionFrameQa = ({ dataDir, actionFrames }) => readJsonArtifact({
  dataDir,
  targetPath: actionFrames?.qa,
  label: 'Action frame QA'
})

function createActionFrameReviewGate ({ dataDir, run }) {
  if (!run.artifacts?.actionFrames) {
    return {
      qa: null,
      reviewGate: {
        status: 'ready',
        ready: true,
        reason: ''
      },
      qaWarnings: [],
      repairs: [],
      visiblePixelSummary: {
        totalVisiblePixels: 0,
        invalidFrameCount: 0
      }
    }
  }

  const qa = readActionFrameQa({ dataDir, actionFrames: run.artifacts.actionFrames })
  const frames = Array.isArray(qa?.frames) ? qa.frames : []
  const totalVisiblePixels = frames.reduce((sum, frame) => {
    const visiblePixels = Number(frame?.visiblePixels)
    return Number.isFinite(visiblePixels) && visiblePixels > 0
      ? sum + visiblePixels
      : sum
  }, 0)
  const invalidFrameCount = frames.reduce((count, frame) => {
    const visiblePixels = Number(frame?.visiblePixels)
    return !Number.isFinite(visiblePixels) || visiblePixels < 1
      ? count + 1
      : count
  }, 0)

  let reviewGate = {
    status: 'ready',
    ready: true,
    reason: 'Action-frame QA passed. Review the generated frames and approve when the motion looks correct.'
  }

  try {
    assertRunActionFrameQaPassed({ dataDir, run, operation: 'approval' })
  } catch (_) {
    reviewGate = {
      status: 'blocked',
      ready: false,
      reason: 'Repair or regenerate frames before approval. Action-frame QA is blocked.'
    }
  }

  return {
    qa,
    reviewGate,
    qaWarnings: Array.isArray(qa?.warnings) ? qa.warnings : [],
    repairs: Array.isArray(qa?.repairs) ? qa.repairs : [],
    visiblePixelSummary: {
      totalVisiblePixels,
      invalidFrameCount
    }
  }
}

const createActionReview = ({ dataDir, run }) => {
  const actionFrames = run.artifacts?.actionFrames
  const action = Array.isArray(run.generationTask?.actions) ? run.generationTask.actions[0] : null
  if (!actionFrames) return null
  const reviewState = createActionFrameReviewGate({ dataDir, run })
  const qa = reviewState.qa
  const actionId = actionFrames.actionId
  const frameCount = actionFrames.frameCount || action?.frameCount || 0
  const previewFrames = Array.from({ length: Math.min(32, Math.max(0, Number(frameCount) || 0)) }, (_entry, index) => {
    const fileName = `${String(index + 1).padStart(4, '0')}.png`
    return {
      fileName,
      width: actionFrames.frameWidth || 0,
      height: actionFrames.frameHeight || 0,
      url: `/api/runs/${encodeURIComponent(run.runId)}/action-frames/${encodeURIComponent(actionId)}/${fileName}`
    }
  })
  const playback = createPlaybackDiagnostics({
    frameCount,
    loop: Boolean(qa?.loop ?? action?.loop),
    frameDurationsMs: qa?.playback?.frameDurationsMs
  })
  return {
    actionId: createPublicText({ dataDir, value: actionId }),
    name: createPublicText({ dataDir, value: actionFrames.name || action?.name || actionFrames.actionId }),
    frameCount,
    frameWidth: actionFrames.frameWidth || 0,
    frameHeight: actionFrames.frameHeight || 0,
    playback: createPublicLogValue({ dataDir, value: playback }),
    qa: toDataRelativePath({ dataDir, targetPath: actionFrames.qa }),
    reviewGate: createPublicLogValue({ dataDir, value: reviewState.reviewGate }),
    qaStatus: createPublicText({ dataDir, value: reviewState.reviewGate.status }),
    qaWarnings: createPublicTextList({ dataDir, values: reviewState.qaWarnings }),
    repairs: createPublicLogValue({ dataDir, value: reviewState.repairs }),
    visiblePixelSummary: createPublicLogValue({ dataDir, value: reviewState.visiblePixelSummary }),
    contactSheet: toDataRelativePath({ dataDir, targetPath: actionFrames.contactSheet }),
    contactSheetUrl: actionFrames.contactSheet
      ? `/api/runs/${encodeURIComponent(run.runId)}/action-frames/${encodeURIComponent(actionId)}/contact-sheet.png`
      : '',
    previewFrames,
    triggerProposal: createPublicLogValue({ dataDir, value: actionFrames.triggerProposal || action?.triggerProposal || { type: 'unbound' } }),
    importStatus: run.importStatus || 'not-imported'
  }
}

module.exports = {
  readActionFrameQa,
  createActionFrameReviewGate,
  createActionReview
}
