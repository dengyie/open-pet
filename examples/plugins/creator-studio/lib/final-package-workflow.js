// Shared orchestration only. Host callbacks own generation, checkpoint IO and
// packaging; callers own job leases, publication and replacement rollback.
const canRepairPackage = ({ error, run, actionResults, repairableActionIds, mirrorRunningLeft }) => {
  const targets = Array.isArray(error?.repairTargets) ? error.repairTargets : []
  if (targets.some(target => !target || typeof target !== 'object' || Array.isArray(target))) return false
  const ids = targets.map(target => target.actionId)
  return error?.code === 'final_package_visual_gate_failed' && !error.reprocessedActionIds?.length &&
    error.gate?.ok === false && error.gate.outcome === 'repair' &&
    run.qualityFirst?.finalPackageRepair?.attempted !== true && /^[a-f0-9]{64}$/.test(String(error.boardSha256 || '')) &&
    targets.length > 0 && targets.length <= 7 && new Set(ids).size === targets.length &&
    targets.every(target => target.actionId !== 'idle' && target.actionId !== 'running-left' &&
      repairableActionIds.includes(target.actionId) && actionResults[target.actionId]?.ok === true &&
      (target.actionId !== 'running-right' || typeof mirrorRunningLeft === 'function') &&
      Array.isArray(target.failureCodes) && target.failureCodes.length > 0 && target.failureCodes.length <= 9 &&
      target.failureCodes.every(code => /^visual-defect-[a-z-]+$/.test(String(code))))
}

const safeEvidencePath = value => {
  const normalized = String(value || '').trim().replace(/\\/g, '/')
  return !normalized || normalized.startsWith('/') || /^[a-z][a-z0-9+.-]*:/i.test(normalized) || normalized.split('/').includes('..')
    ? '' : normalized
}

const assertFinalPackageArtifacts = packageResult => {
  if (!packageResult || typeof packageResult !== 'object' || !packageResult.artifacts ||
    typeof packageResult.artifacts !== 'object' || Array.isArray(packageResult.artifacts)) {
    throw Object.assign(new Error('Quality-first final package artifacts are missing'), {
      code: 'quality_first_final_package_missing', retryable: false
    })
  }
}

const finalizePackageWithRepair = async ({
  run, canonical, profile, actionResults, repairableActionIds, finalPackageActionId,
  finalizePackage, runAction, mirrorRunningLeft, persistActionResult, persistActionResults,
  persistRunState, serializeActionResult, now = () => new Date().toISOString()
}) => {
  let durableRun = run
  let results = { ...actionResults }
  let packageResult
  const persistProgress = async (currentStep, state = {}) => {
    durableRun = {
      ...durableRun, currentStep, updatedAt: now(),
      qualityFirst: { ...durableRun.qualityFirst, ...state, actionResults: { ...results },
        nextAction: currentStep === 'final-package' ? 'finalize-package' : currentStep }
    }
    await persistRunState(durableRun)
  }
  try {
    packageResult = await finalizePackage({ run: durableRun, canonical, profile, actionResults: results, finalPackageActionId })
  } catch (error) {
    if (!canRepairPackage({ error, run: durableRun, actionResults: results, repairableActionIds, mirrorRunningLeft })) throw error
    // Reserve the single round before any paid dispatch, preserving the latest
    // run status, lease and completed actions. Never restore the entry snapshot.
    const targets = error.repairTargets.map(target => ({ actionId: target.actionId, failureCodes: [...target.failureCodes] }))
    await persistProgress('final-package', {
      phase: 'repairing-final-package', finalPackageRepair: {
        attempted: true, boardSha256: error.boardSha256,
        evidenceRelativePath: safeEvidencePath(error.evidenceRelativePath), targets
      }
    })
    for (const target of targets) {
      await persistProgress(target.actionId)
      const repaired = await runAction({ ...target, canonical, profile, reasonDirectedRepair: true, forceNewVideoBatch: true })
      if (repaired?.ok !== true) throw error
      const mirrored = target.actionId === 'running-right'
        ? await mirrorRunningLeft({ source: repaired, profile, canonical }) : null
      if (target.actionId === 'running-right' && mirrored?.ok !== true) throw error
      const batch = [{ actionId: target.actionId, result: repaired },
        ...(mirrored ? [{ actionId: 'running-left', result: mirrored }] : [])]
      // Prepare both directions before publication. Production Host supports a
      // single atomic checkpoint write; sequential callbacks support old hosts.
      if (mirrored && typeof persistActionResults === 'function') {
        await persistActionResults({ results: batch, canonical, profile })
      } else {
        for (const entry of batch) await persistActionResult({ ...entry, canonical, profile })
      }
      results = { ...results, ...Object.fromEntries(batch.map(({ actionId, result }) => [actionId, serializeActionResult(result)])) }
      await persistProgress(target.actionId)
    }
    await persistProgress('final-package')
    // A second refusal propagates directly; it can never open another round.
    packageResult = await finalizePackage({ run: durableRun, canonical, profile, actionResults: results, finalPackageActionId })
  }
  assertFinalPackageArtifacts(packageResult)
  return { run: durableRun, actionResults: results, packageResult }
}

module.exports = { assertFinalPackageArtifacts, finalizePackageWithRepair }
