const { assertRetainedCandidateAssetCurrent } = require('../backend-runner/candidate-validation')
const { loadRetainedQualityFirstActionCandidates } = require('../host-model-bridge/generation-records')

const createReprocessActionCheckpoint = ({ crypto, dataDir, path, run, materializeActionCandidate, mirrorRunningLeft, prepareActionCheckpoint }) => {
  const runId = run.runId
  return async ({ actionId, retained, source, canonical, profile, result }) => {
    const fail = (reason, cause) => Object.assign(new Error(`Cannot reprocess accepted action checkpoint ${actionId}: ${reason}`, { cause }), {
      code: 'action_checkpoint_reprocess_failed', actionId, retryable: false
    })
    const accepted = run.qualityFirst?.actionResults?.[actionId] || result
    let reprocessed
    if (retained.row.quality === 'approved-mirror') {
      if (!source) throw fail('accepted running-right source is missing')
      reprocessed = await mirrorRunningLeft({ source: {
        selectedCandidateId: source.selectedCandidateId || run.qualityFirst?.actionResults?.['running-right']?.selectedCandidateId,
        selectedCandidate: { model: source.model, processed: { frames: source.row.frames } }
      } })
    } else {
      const selectedCandidateId = retained.selectedCandidateId || accepted?.selectedCandidateId
      if (!selectedCandidateId || (accepted?.selectedCandidateId && accepted.selectedCandidateId !== selectedCandidateId)) {
        throw fail('selected source candidate is missing or no longer matches the accepted action')
      }
      const candidateView = accepted?.candidates?.find(candidate => candidate.candidateId === selectedCandidateId)
      const expected = retained.bindings
      const [candidate] = loadRetainedQualityFirstActionCandidates({ dataDir, runId, actionId, selectedCandidateId,
        matchBindings: bindings => bindings?.planHash === expected.planHash &&
          bindings.canonicalHash === expected.canonicalHash &&
          bindings.profileHash === (actionId === 'idle' ? '' : expected.profileHash) &&
          bindings.qualityProfileHash === expected.qualityProfileHash &&
          Number.isInteger(bindings.processorVersion) && bindings.processorVersion > 0 &&
          bindings.processorVersion <= expected.processorVersion
      })
      if (!candidate?.rawPath || (candidateView?.sha256 && candidateView.sha256 !== candidate.sha256)) {
        throw fail('retained source candidate is missing or its hash or bindings do not match')
      }
      const relativePath = path.relative(dataDir, candidate.rawPath).split(path.sep).join('/')
      try {
        assertRetainedCandidateAssetCurrent({ dataDir, runId, candidate: { relativePath, sha256: candidate.sha256 } })
        reprocessed = await materializeActionCandidate({
          actionId, canonical, profile, candidate: { ...candidate, relativePath },
          outputDir: path.join(dataDir, 'runs', runId, 'quality-first', 'reprocessed', actionId, crypto.randomUUID())
        })
      } catch (error) {
        throw fail(error.message, error)
      }
      if (reprocessed.selectedCandidate?.qa?.ok !== true) {
        throw fail(`candidate technical QA rejected the row: ${(reprocessed.selectedCandidate?.qa?.failures || []).join(', ')}`)
      }
    }
    if (reprocessed?.ok !== true) throw fail('reprocessed row is incomplete')
    const prepared = await prepareActionCheckpoint({ actionId, result: reprocessed, canonical, profile })
    return { ...retained, selectedCandidateId: prepared.selectedCandidateId, bindings: prepared.bindings, row: prepared.row }
  }
}

module.exports = { createReprocessActionCheckpoint }
