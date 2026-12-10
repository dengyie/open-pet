const http = require('http')
const fs = require('fs')
const path = require('path')
const { appendRunLog, listRuns, readRun, readRunLogs, recoverStaleGeneratingRuns, updateRunStatus } = require('../lib/run-store')
const { runGenerationStep } = require('../lib/backend-runner')
const { callBridge } = require('../lib/bridge-client')
const { repairActionFrameFromGeneratedImage } = require('../lib/action-frame-builder')
const { assertRunActionFrameQaPassed } = require('../lib/action-frame-qa')
const { assertRunFullPetQaPassed } = require('../lib/full-pet-qa')
const { normalizeHumanApproval } = require('../lib/human-approval')
const { answerTaskQuestion, confirmTaskRun, draftTaskRun, updateTaskDraft } = require('../lib/task-workflow')
const { usesHostProviderBackend } = require('../lib/backend-mode')
const {
  SAFE_FRAME_FILE_PATTERN,
  validateLoopbackRequest,
  sendJson,
  sendPng,
  sendWebp,
  sendGif,
  sendHtml,
  readJsonBody,
  assertPathInsideDataDir,
  toDataRelativePath,
  resolveDataRelativeArtifactPath,
  readJsonArtifact
} = require('./studio-http-helpers')
const {
  OFFICIAL_FULL_PET_ACTION_ID_SET,
  createPublicText,
  createPublicLogEntry,
  isDeveloperMode,
  readFullPetAtlasValidation,
  createActionReview,
  createFullPetReview,
  createPublicRun
} = require('./studio-public-views')

const sendError = (response, error, { dataDir } = {}) => {
  const statusCode = Number.isInteger(error.statusCode)
    ? error.statusCode
    : /valid JSON|too large|invalid|remaining questions|not pending|required|requires|must/i.test(error.message || '')
      ? 400
      : 500
  sendJson(response, statusCode, {
    ok: false,
    error: createPublicText({ dataDir, value: error.message || 'Creator Studio service failed' }),
    ...(error.run ? {
      run: createPublicRun({ dataDir, run: error.run }),
      actionReview: createActionReview({ dataDir, run: error.run }),
      fullPetReview: createFullPetReview({ dataDir, run: error.run })
    } : {})
  })
}

const getActionFramePath = ({ dataDir, run, actionId, fileName }) => {
  const actionFrames = run.artifacts?.actionFrames
  if (!actionFrames || actionFrames.actionId !== actionId) throw new Error('Action frame preview is not available')
  if (!SAFE_FRAME_FILE_PATTERN.test(fileName || '')) throw new Error('Action frame file name is invalid')
  const framesDir = assertPathInsideDataDir({
    dataDir,
    targetPath: actionFrames.framesDir,
    label: 'Action frames directory'
  })
  const framePath = assertPathInsideDataDir({
    dataDir,
    targetPath: path.join(framesDir, fileName),
    label: 'Action frame preview'
  })
  if (!fs.existsSync(framePath)) throw new Error('Action frame preview is missing')
  return framePath
}

const getActionContactSheetPath = ({ dataDir, run, actionId }) => {
  const actionFrames = run.artifacts?.actionFrames
  if (!actionFrames || actionFrames.actionId !== actionId) throw new Error('Action contact sheet is not available')
  const contactSheetPath = assertPathInsideDataDir({
    dataDir,
    targetPath: actionFrames.contactSheet,
    label: 'Action contact sheet'
  })
  if (!fs.existsSync(contactSheetPath)) throw new Error('Action contact sheet is missing')
  return contactSheetPath
}

const getFullPetSpritesheetPath = ({ dataDir, run }) => {
  const spritesheetPath = run.artifacts?.spritesheet
  if (!spritesheetPath) throw new Error('Full-pet spritesheet is not available')
  const absolutePath = assertPathInsideDataDir({
    dataDir,
    targetPath: spritesheetPath,
    label: 'Full-pet spritesheet'
  })
  if (!fs.existsSync(absolutePath)) throw new Error('Full-pet spritesheet is missing')
  return absolutePath
}

const getFullPetSourceImagePath = ({ dataDir, run }) => {
  const firstOutput = Array.isArray(run.artifacts?.generatedImage?.outputs)
    ? run.artifacts.generatedImage.outputs[0]
    : null
  const sourceImageValidation = readJsonArtifact({
    dataDir,
    targetPath: run.artifacts?.sourceImageQa,
    label: 'Full-pet source image QA'
  })
  const sourceCandidate = firstOutput?.dataRelativePath || sourceImageValidation?.sourceRelativePath
  if (!sourceCandidate) throw new Error('Full-pet source image is not available')
  const absolutePath = assertPathInsideDataDir({
    dataDir,
    targetPath: sourceCandidate,
    label: 'Full-pet source image'
  })
  if (!fs.existsSync(absolutePath)) throw new Error('Full-pet source image is missing')
  return absolutePath
}

const getFullPetVisualReviewContactSheetPath = ({ dataDir, run }) => {
  const atlasValidation = readFullPetAtlasValidation({ dataDir, run })
  const visualReview = atlasValidation?.visualReview
  if (!visualReview?.contactSheet) throw new Error('Full-pet visual review contact sheet is not available')
  return resolveDataRelativeArtifactPath({
    dataDir,
    relativePath: visualReview.contactSheet,
    label: 'Full-pet visual review contact sheet',
    expectedExtension: '.png'
  })
}

const getFullPetVisualReviewPreviewPath = ({ dataDir, run, actionId }) => {
  const safeActionId = String(actionId || '').trim()
  if (!OFFICIAL_FULL_PET_ACTION_ID_SET.has(safeActionId)) {
    throw new Error('Full-pet visual review action id is invalid')
  }
  const atlasValidation = readFullPetAtlasValidation({ dataDir, run })
  const preview = Array.isArray(atlasValidation?.visualReview?.previews)
    ? atlasValidation.visualReview.previews.find((entry) => String(entry?.actionId || '').trim() === safeActionId)
    : null
  if (!preview?.path) throw new Error('Full-pet visual review preview is not available')
  return resolveDataRelativeArtifactPath({
    dataDir,
    relativePath: preview.path,
    label: 'Full-pet visual review preview',
    expectedExtension: '.gif'
  })
}

const handlePost = async ({ request, response, dataDir, url, signal }) => {
  try {
    const retryActionMatch = url.pathname.match(/^\/api\/runs\/([^/]+)\/actions\/([^/]+)\/retry$/)
    const retryIdentityMatch = url.pathname.match(/^\/api\/runs\/([^/]+)\/identity\/retry$/)
    if (retryActionMatch || retryIdentityMatch) {
      const repairToken = request.headers['x-openpet-creator-studio-repair-token']
      if (typeof repairToken !== 'string' || !repairToken) {
        sendJson(response, 401, { ok: false, error: 'Open Creator Studio from OpenPet to authorize repairs' })
        return true
      }
      await readJsonBody(request)
      const runId = decodeURIComponent((retryActionMatch || retryIdentityMatch)[1])
      const payload = retryActionMatch
        ? { command: 'retry-action', runId, actionId: decodeURIComponent(retryActionMatch[2]) }
        : { command: 'retry-identity', runId }
      const { result: output } = await callBridge('/creator/repair', payload, { repairToken, signal })
      sendJson(response, 200, {
        ok: true,
        run: createPublicRun({ dataDir, run: output.run }),
        actionReview: createActionReview({ dataDir, run: output.run }),
        fullPetReview: createFullPetReview({ dataDir, run: output.run }),
        repair: output.repair,
        outputDir: toDataRelativePath({ dataDir, targetPath: output.outputDir })
      })
      return true
    }

    const body = await readJsonBody(request)
    if (url.pathname === '/api/tasks/draft') {
      const output = draftTaskRun({ dataDir, payload: body })
      sendJson(response, 200, {
        ok: true,
        ...output,
        run: createPublicRun({ dataDir, run: output.run })
      })
      return true
    }

    const answerMatch = url.pathname.match(/^\/api\/runs\/([^/]+)\/questions\/([^/]+)\/answer$/)
    if (answerMatch) {
      const output = answerTaskQuestion({
        dataDir,
        runId: decodeURIComponent(answerMatch[1]),
        questionId: decodeURIComponent(answerMatch[2]),
        answer: body.answer
      })
      sendJson(response, 200, {
        ok: true,
        ...output,
        run: createPublicRun({ dataDir, run: output.run })
      })
      return true
    }

    const confirmMatch = url.pathname.match(/^\/api\/runs\/([^/]+)\/confirm$/)
    if (confirmMatch) {
      const output = confirmTaskRun({
        dataDir,
        runId: decodeURIComponent(confirmMatch[1])
      })
      sendJson(response, 200, {
        ok: true,
        ...output,
        run: createPublicRun({ dataDir, run: output.run })
      })
      return true
    }

    const updateTaskMatch = url.pathname.match(/^\/api\/runs\/([^/]+)\/task$/)
    if (updateTaskMatch) {
      const output = updateTaskDraft({
        dataDir,
        runId: decodeURIComponent(updateTaskMatch[1]),
        updates: body
      })
      sendJson(response, 200, {
        ok: true,
        run: createPublicRun({ dataDir, run: output.run }),
        actionReview: createActionReview({ dataDir, run: output.run }),
        fullPetReview: createFullPetReview({ dataDir, run: output.run })
      })
      return true
    }

    const generateMatch = url.pathname.match(/^\/api\/runs\/([^/]+)\/generate-action$/)
    if (generateMatch) {
      const output = await runGenerationStep({
        dataDir,
        runId: decodeURIComponent(generateMatch[1])
      })
      sendJson(response, 200, {
        ok: true,
        run: createPublicRun({ dataDir, run: output.run }),
        actionReview: createActionReview({ dataDir, run: output.run }),
        fullPetReview: createFullPetReview({ dataDir, run: output.run }),
        outputDir: toDataRelativePath({ dataDir, targetPath: output.outputDir })
      })
      return true
    }

    const approveMatch = url.pathname.match(/^\/api\/runs\/([^/]+)\/approve$/)
    if (approveMatch) {
      const runId = decodeURIComponent(approveMatch[1])
      const current = readRun({ dataDir, runId })
      if (current.status !== 'ready_for_review') {
        throw new Error(`Run must be ready_for_review before approval: ${current.status}`)
      }
      const humanApproval = normalizeHumanApproval(body.humanApproval)
      try {
        assertRunActionFrameQaPassed({ dataDir, run: current, operation: 'approval' })
        if (usesHostProviderBackend(current.backend || current.input?.backend)) {
          assertRunFullPetQaPassed({ dataDir, run: current, operation: 'approval' })
        }
      } catch (error) {
        error.run = current
        throw error
      }
      const run = updateRunStatus({
        dataDir,
        runId,
        status: 'approved',
        patch: { reviewStatus: 'approved', currentStep: 'approved', humanApproval }
      })
      appendRunLog({
        dataDir,
        runId,
        level: 'info',
        event: 'run.approved',
        message: `Approved run ${runId}`,
        data: {
          runId,
          approvalSource: humanApproval.source,
          approvedAt: humanApproval.approvedAt,
          evidenceVersion: humanApproval.evidenceVersion
        }
      })
      sendJson(response, 200, {
        ok: true,
        run: createPublicRun({ dataDir, run }),
        actionReview: createActionReview({ dataDir, run }),
        fullPetReview: createFullPetReview({ dataDir, run }),
        importCommand: run.artifacts?.actionFrames ? 'import-approved-action' : 'import-approved-pet'
      })
      return true
    }

    const repairFrameMatch = url.pathname.match(/^\/api\/runs\/([^/]+)\/action-frames\/([^/]+)\/([^/]+)\/repair$/)
    if (repairFrameMatch) {
      const runId = decodeURIComponent(repairFrameMatch[1])
      const actionId = decodeURIComponent(repairFrameMatch[2])
      const fileName = decodeURIComponent(repairFrameMatch[3])
      const run = readRun({ dataDir, runId })
      const actionFrames = run.artifacts?.actionFrames
      const action = Array.isArray(run.generationTask?.actions)
        ? run.generationTask.actions.find((candidate) => candidate.actionId === actionId)
        : null
      if (run.status !== 'ready_for_review') {
        throw new Error(`Action frame repair requires a reviewable run: ${run.status}`)
      }
      if (!actionFrames || actionFrames.actionId !== actionId || !action) {
        throw new Error('Action frame repair is not available')
      }
      if (!run.artifacts?.generatedImage) {
        throw new Error('Action frame repair requires generated image provenance')
      }
      const repair = await repairActionFrameFromGeneratedImage({
        dataDir,
        generationResult: run.artifacts.generatedImage,
        action,
        outputFramesDir: actionFrames.framesDir,
        qaDir: actionFrames.qa ? path.dirname(actionFrames.qa) : path.join(dataDir, 'runs', runId, 'qa'),
        fileName
      })
      const nextRun = updateRunStatus({
        dataDir,
        runId,
        status: run.status,
        patch: {
          currentStep: 'review',
          artifacts: {
            ...run.artifacts,
            actionFrames: {
              ...actionFrames,
              contactSheet: repair.contactSheetPath
            }
          }
        }
      })
      appendRunLog({
        dataDir,
        runId,
        level: 'info',
        event: 'action-frame.repaired',
        message: `Repaired action frame ${fileName}`,
        data: {
          actionId,
          fileName
        }
      })
      sendJson(response, 200, {
        ok: true,
        run: createPublicRun({ dataDir, run: nextRun }),
        actionReview: createActionReview({ dataDir, run: nextRun }),
        repair: {
          actionId: repair.actionId,
          fileName: repair.fileName,
          frameIndex: repair.frameIndex,
          contactSheet: toDataRelativePath({ dataDir, targetPath: repair.contactSheetPath }),
          qa: toDataRelativePath({ dataDir, targetPath: repair.qaPath })
        }
      })
      return true
    }

    return false
  } catch (error) {
    sendError(response, error, { dataDir })
    return true
  }
}

const createCreatorStudioServer = ({ dataDir, dashboardPath }) => http.createServer(async (request, response) => {
  const controller = new AbortController()
  const abort = () => {
    if (!controller.signal.aborted) controller.abort(new Error('Creator Studio client disconnected'))
  }
  const cleanup = () => {
    request.off('aborted', abort)
    response.off('close', close)
    response.off('finish', cleanup)
    request.socket?.off('close', close)
  }
  const close = () => {
    if (!response.writableEnded) abort()
    cleanup()
  }
  request.once('aborted', abort)
  response.once('close', close)
  response.once('finish', cleanup)
  request.socket?.once('close', close)
  const validation = validateLoopbackRequest(request)
  if (!validation.ok) {
    sendJson(response, validation.statusCode, { ok: false, error: validation.error })
    return
  }
  const { url, method } = validation
  if (url.pathname === '/health') {
    sendJson(response, 200, { ok: true, service: 'creator-studio' })
    return
  }
  if (method === 'POST') {
    if (await handlePost({ request, response, dataDir, url, signal: controller.signal })) return
  }
  if (method !== 'GET' && method !== 'HEAD') {
    sendJson(response, url.pathname.startsWith('/api/') ? 404 : 405, {
      ok: false,
      error: url.pathname.startsWith('/api/') ? 'Not found' : 'Method not allowed'
    })
    return
  }
  if (url.pathname === '/api/runs') {
    recoverStaleGeneratingRuns({ dataDir })
    sendJson(response, 200, {
      ok: true,
      runs: listRuns({ dataDir }).map((run) => createPublicRun({ dataDir, run, developerMode: isDeveloperMode(url) }))
    })
    return
  }

  const runMatch = url.pathname.match(/^\/api\/runs\/([^/]+)(\/logs)?$/)
  if (runMatch) {
    recoverStaleGeneratingRuns({ dataDir })
    const runId = decodeURIComponent(runMatch[1])
    try {
      if (runMatch[2] === '/logs') {
        sendJson(response, 200, {
          ok: true,
          runId,
          logs: readRunLogs({ dataDir, runId }).map((entry) => createPublicLogEntry({ dataDir, entry }))
        })
        return
      }
      const run = readRun({ dataDir, runId })
      sendJson(response, 200, {
        ok: true,
        run: createPublicRun({ dataDir, run, developerMode: isDeveloperMode(url) }),
        actionReview: createActionReview({ dataDir, run }),
        fullPetReview: createFullPetReview({ dataDir, run })
      })
      return
    } catch (error) {
      sendJson(response, 404, { ok: false, error: error.message || 'Run not found' })
      return
    }
  }

  const contactSheetMatch = url.pathname.match(/^\/api\/runs\/([^/]+)\/action-frames\/([^/]+)\/contact-sheet\.png$/)
  if (contactSheetMatch) {
    try {
      const run = readRun({ dataDir, runId: decodeURIComponent(contactSheetMatch[1]) })
      const contactSheetPath = getActionContactSheetPath({
        dataDir,
        run,
        actionId: decodeURIComponent(contactSheetMatch[2])
      })
      sendPng(response, contactSheetPath)
      return
    } catch (error) {
      sendJson(response, 404, { ok: false, error: error.message || 'Action contact sheet not found' })
      return
    }
  }

  const actionFrameMatch = url.pathname.match(/^\/api\/runs\/([^/]+)\/action-frames\/([^/]+)\/([^/]+)$/)
  if (actionFrameMatch) {
    try {
      const run = readRun({ dataDir, runId: decodeURIComponent(actionFrameMatch[1]) })
      const framePath = getActionFramePath({
        dataDir,
        run,
        actionId: decodeURIComponent(actionFrameMatch[2]),
        fileName: decodeURIComponent(actionFrameMatch[3])
      })
      sendPng(response, framePath)
      return
    } catch (error) {
      sendJson(response, 404, { ok: false, error: error.message || 'Action frame preview not found' })
      return
    }
  }

  const fullPetContactSheetMatch = url.pathname.match(/^\/api\/runs\/([^/]+)\/full-pet\/contact-sheet\.png$/)
  if (fullPetContactSheetMatch) {
    try {
      const run = readRun({ dataDir, runId: decodeURIComponent(fullPetContactSheetMatch[1]) })
      const contactSheetPath = getFullPetVisualReviewContactSheetPath({ dataDir, run })
      sendPng(response, contactSheetPath)
      return
    } catch (error) {
      sendJson(response, 404, { ok: false, error: error.message || 'Full-pet visual review contact sheet not found' })
      return
    }
  }

  const fullPetPreviewMatch = url.pathname.match(/^\/api\/runs\/([^/]+)\/full-pet\/previews\/([^/]+)\.gif$/)
  if (fullPetPreviewMatch) {
    try {
      const run = readRun({ dataDir, runId: decodeURIComponent(fullPetPreviewMatch[1]) })
      const previewPath = getFullPetVisualReviewPreviewPath({
        dataDir,
        run,
        actionId: decodeURIComponent(fullPetPreviewMatch[2])
      })
      sendGif(response, previewPath)
      return
    } catch (error) {
      sendJson(response, 404, { ok: false, error: error.message || 'Full-pet visual review preview not found' })
      return
    }
  }

  const spritesheetMatch = url.pathname.match(/^\/api\/runs\/([^/]+)\/spritesheet\.webp$/)
  if (spritesheetMatch) {
    try {
      const run = readRun({ dataDir, runId: decodeURIComponent(spritesheetMatch[1]) })
      const spritesheetPath = getFullPetSpritesheetPath({ dataDir, run })
      sendWebp(response, spritesheetPath)
      return
    } catch (error) {
      sendJson(response, 404, { ok: false, error: error.message || 'Full-pet spritesheet not found' })
      return
    }
  }

  const sourceImageMatch = url.pathname.match(/^\/api\/runs\/([^/]+)\/source-image\.png$/)
  if (sourceImageMatch) {
    try {
      const run = readRun({ dataDir, runId: decodeURIComponent(sourceImageMatch[1]) })
      const sourceImagePath = getFullPetSourceImagePath({ dataDir, run })
      sendPng(response, sourceImagePath)
      return
    } catch (error) {
      sendJson(response, 404, { ok: false, error: error.message || 'Full-pet source image not found' })
      return
    }
  }

  if (url.pathname.startsWith('/api/')) {
    sendJson(response, 404, { ok: false, error: 'Not found' })
    return
  }

  sendHtml(response, dashboardPath)
})

const startCreatorStudioService = () => {
  const port = Number(process.env.OPENPET_CREATOR_STUDIO_PORT || 8794)
  const dashboardPath = path.join(__dirname, '..', 'web', 'dashboard', 'index.html')
  const server = createCreatorStudioServer({
    dataDir: process.env.OPENPET_DATA_DIR || '',
    dashboardPath
  })
  server.on('error', (error) => {
    console.error(`Creator Studio server error: ${error?.message || error}`)
    process.exitCode = 1
  })
  server.listen(port, '127.0.0.1', () => {
    console.log(`Creator Studio dashboard listening on http://127.0.0.1:${port}`)
  })
  const shutdown = () => server.close(() => process.exit(0))
  process.on('SIGTERM', shutdown)
  process.on('SIGINT', shutdown)
  return server
}

if (require.main === module) {
  startCreatorStudioService()
}

module.exports = {
  createCreatorStudioServer,
  startCreatorStudioService
}
