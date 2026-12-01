// The video owner service treats any defined resumeTask exclusively as receipt
// recovery. It validates that receipt and never falls back to a generation POST.
export async function runCreatorVideoCall(options = {}) {
	if (options.payload?.resumeTask !== undefined) {
		if (typeof options.operation !== "function") throw new TypeError("Creator video recovery operation is required")
		return options.operation({ signal: options.signal ?? null })
	}
	return runCreatorProviderCall(options)
}

export async function runCreatorProviderCall({ pluginId, payload = {}, signal = null, hatchAgentFactory, actionImageRetry, actionEvaluatorRetry, operation } = {}) {
	if (typeof operation !== "function") throw new TypeError("Creator Provider operation is required")
	const runId = String(payload?.runId || "").trim()
	const shouldAccount = pluginId === "openpet.creator-studio" && runId
	const agent = shouldAccount && typeof hatchAgentFactory === "function" ? hatchAgentFactory() : null
	const retry = agent && actionImageRetry?.runId === runId && actionImageRetry.actionId === payload?.traceContext?.actionId ? actionImageRetry : null
	const evaluatorRetry = agent && actionEvaluatorRetry?.runId === runId && actionEvaluatorRetry.actionId === payload?.traceContext?.actionId ? actionEvaluatorRetry : null
	const runProviderAttempt = async (attempt, { timeoutMs } = {}) => {
		const reservation = agent?.reserveProviderCall
			? agent.reserveProviderCall({ runId, timeoutMs: Math.max(0, Number(timeoutMs) || 0), ...(retry ? { actionImageRetry: retry } : {}), ...(evaluatorRetry ? { actionEvaluatorRetry: evaluatorRetry } : {}) })
			: null
		let result
		try {
			result = await attempt()
		} catch (error) {
			if (reservation) {
				const httpStatus = String(error?.message || "").match(/HTTP\s+(\d{3})/i)?.[1]
				agent.recordProviderCall({
					runId,
					reservationId: reservation.reservationId,
					budgetLedger: reservation.budgetLedger,
					ok: false,
					code: httpStatus ? `http-${httpStatus}` : String(error?.code || "provider-request-error").slice(0, 80),
				})
			}
			throw error
		}
		if (reservation) {
			agent.recordProviderCall({
				runId,
				reservationId: reservation.reservationId,
				budgetLedger: reservation.budgetLedger,
				ok: true,
				code: "ok",
				estimatedCost: result?.usage?.estimatedCostUsd ?? null,
			})
		}
		return result
	}
	if (retry) return operation({ signal, runProviderAttempt })
	return runProviderAttempt(() => operation({ signal }), { timeoutMs: payload?.timeoutMs })
}
