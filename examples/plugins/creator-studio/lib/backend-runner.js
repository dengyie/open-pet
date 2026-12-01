const { runQualityFirstIdentityStage, createBackendStatus, shouldRestartIdentityPlanning, assertTaskReadyForGeneration, acceptQualityFirstCanonicalIdentity, runQualityFirstIdentityRetry } = require('./backend-runner/identity-lifecycle')
const { acceptQualityFirstActionCandidate } = require('./backend-runner/action-acceptance')
const { runQualityFirstActionRepair } = require('./backend-runner/action-repair')
const { readRun, createGenerationLease, appendRunLog, writeRun, createGenerationLeaseHeartbeat, updateRunStatus } = require('./run-store')
const { normalizeCreatorBackend, FIXTURE_BACKEND, PROVIDER_BACKEND } = require('./backend-mode')
const { createQualityFirstHostRuntime, generateViaHostModelBridge } = require('./host-model-bridge')
const { getBackendAdapter } = require('./backend-adapters')
const { persistGeneratedImageAttempt, isHostGeneratedSingleActionRun, buildHostGeneratedActionOutput, buildHostGeneratedRunOutput, createFailedGenerationAttempt } = require('./backend-runner/host-output')

const runGenerationStep = async ({ dataDir, runId, now = () => new Date().toISOString(), createRuntime = createQualityFirstHostRuntime }) => {
  const run = readRun({ dataDir, runId })
  const backend = normalizeCreatorBackend(run.backend || run.input?.backend, FIXTURE_BACKEND)
  if (run.status === 'generating') {
    const error = new Error(`Creator Studio run is already generating: ${runId}`)
    error.statusCode = 409
    error.run = run
    throw error
  }
  if (backend === PROVIDER_BACKEND && run.generationTask?.mode === 'full-pet' && run.generationTask?.pipeline !== 'quality-first-v1') {
    const error = new Error('Creator Studio legacy full-pet keyframe pipeline has been removed; create a quality-first-v1 run')
    error.code = 'legacy_full_pet_pipeline_removed'
    error.statusCode = 409
    throw error
  }
  if (backend === PROVIDER_BACKEND && run.generationTask?.mode === 'full-pet' && run.generationTask?.pipeline === 'quality-first-v1') {
    let runtime
    try {
      runtime = await createRuntime({ dataDir, run })
    } catch (error) {
      // Sprite planning runs before the identity stage creates its generation
      // lease. Persist its failure explicitly so Creator can show a retry and
      // retry-identity can resume this same run without a sprite-plan.json.
      const failedAt = now()
      const failureCode = String(error?.code || (Number(error?.providerStatus) >= 500 ? 'provider_unavailable' : 'sprite_planning_failed'))
        .replace(/[^A-Za-z0-9:_-]/g, '_')
        .slice(0, 120)
      const failedRun = updateRunStatus({
        dataDir,
        runId,
        status: 'failed',
        patch: {
          currentStep: 'planning',
          error: error?.message || 'Hatch-pet planning failed',
          backendStatus: createBackendStatus({
            backend: PROVIDER_BACKEND,
            state: 'failed',
            message: error?.message || 'Hatch-pet planning failed',
            updatedAt: failedAt
          })
        },
        now: () => failedAt
      })
      appendRunLog({
        dataDir,
        runId,
        level: 'error',
        event: 'quality-first.planning.failed',
        message: 'Hatch-pet planning failed before image generation',
        data: {
          failureCode,
          providerStatus: Math.max(0, Number(error?.providerStatus) || 0),
          plannerCalls: Math.max(0, Number(error?.budgetLedger?.usage?.plannerCalls) || 0)
        },
        now: () => failedAt
      })
      error.run = failedRun
      throw error
    }
    return runQualityFirstIdentityStage({
      dataDir,
      runId,
      orchestrator: runtime.orchestrator,
      plan: runtime.plan,
      sourceReference: runtime.sourceReference,
      actions: ['idle'],
      requireIdentityReviewBeforeActions: runtime.requireIdentityReviewBeforeActions,
      now
    })
  }
  const startedAt = now()
  const generationLease = createGenerationLease({
    commandId: 'run-step',
    startedAt,
    leaseId: `${runId}-run-step-${startedAt}`
  })
  appendRunLog({
    dataDir,
    runId,
    level: 'info',
    event: 'generate.start',
    message: `Generation started with ${backend} backend`,
    data: { backend },
    now: () => startedAt
  })
  writeRun({
    dataDir,
    run: {
      ...run,
      status: 'generating',
      currentStep: 'generate',
      updatedAt: startedAt,
      humanApproval: undefined,
      importedActionId: '',
      importedPackId: '',
      activatedPackId: '',
      triggerProposalSubmission: undefined,
      reviewStatus: 'pending',
      importStatus: 'not-imported',
      generationLease,
      backendStatus: createBackendStatus({
        backend,
        state: 'running',
        updatedAt: startedAt
      }),
      error: ''
    }
  })
  const stopLeaseHeartbeat = createGenerationLeaseHeartbeat({
    dataDir,
    runId,
    leaseId: generationLease.leaseId,
    now
  })

  try {
    assertTaskReadyForGeneration(run)
    let output
    if (backend === FIXTURE_BACKEND) {
      output = await getBackendAdapter(backend).run({ dataDir, runId, now })
    } else {
      const generationResult = await generateViaHostModelBridge({ backend, run, dataDir })
      const runWithGeneratedImage = persistGeneratedImageAttempt({ dataDir, run, generationResult, now })
      output = isHostGeneratedSingleActionRun(runWithGeneratedImage)
        ? await buildHostGeneratedActionOutput({ dataDir, run: runWithGeneratedImage, generationResult, now })
        : await buildHostGeneratedRunOutput({ dataDir, run: runWithGeneratedImage, generationResult, now })
    }
    const completedAt = now()
    const { generationLease: _generationLease, ...outputRun } = output.run
    const completedRun = {
      ...outputRun,
      backendStatus: createBackendStatus({
        backend,
        state: 'ready',
        updatedAt: completedAt
      }),
      updatedAt: completedAt,
      error: ''
    }
    writeRun({ dataDir, run: completedRun })
    appendRunLog({
      dataDir,
      runId,
      level: 'info',
      event: 'generate.complete',
      message: `Generation completed with ${backend} backend`,
      data: {
        backend,
        outputDir: output.outputDir || '',
        bundlePath: output.bundlePath || ''
      },
      now: () => completedAt
    })
    return { ...output, run: completedRun }
  } catch (error) {
    const failedAt = now()
    const failedGenerationAttempt = createFailedGenerationAttempt({
      generationResult: error?.partialGenerationResult,
      error,
      failedAt
    })
    if (failedGenerationAttempt) {
      persistGeneratedImageAttempt({
        dataDir,
        run,
        generationResult: failedGenerationAttempt,
        now: () => failedAt
      })
    }
    const failedRun = updateRunStatus({
      dataDir,
      runId,
      status: 'failed',
      patch: {
        currentStep: 'generate',
        backendStatus: createBackendStatus({
          backend: error.backend || backend,
          state: error.state || 'failed',
          message: error.message || 'Creator Studio generation failed',
          updatedAt: failedAt
        }),
        error: error.message || 'Creator Studio generation failed',
        generationLease: undefined
      },
      now: () => failedAt
    })
    appendRunLog({
      dataDir,
      runId,
      level: 'error',
      event: 'generate.failed',
      message: error.message || 'Creator Studio generation failed',
      data: {
        backend: error.backend || backend,
        state: error.state || 'failed'
      },
      now: () => failedAt
    })
    error.run = failedRun
    throw error
  } finally {
    stopLeaseHeartbeat()
  }
}

module.exports = {
  acceptQualityFirstActionCandidate,
  acceptQualityFirstCanonicalIdentity,
  buildHostGeneratedActionOutput,
  persistGeneratedImageAttempt,
  runGenerationStep,
  runQualityFirstActionRepair,
  runQualityFirstIdentityRetry,
  runQualityFirstIdentityStage,
  shouldRestartIdentityPlanning
}
