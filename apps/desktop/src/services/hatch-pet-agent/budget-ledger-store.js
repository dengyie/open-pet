/**
 * Disk-backed budget ledger resolution, atomic persistence, retry window management,
 * and provider/evaluator reservation accounting for a Hatch-pet service instance.
 */

const fs = require('fs')
const path = require('path')
const { renameWithWindowsRetrySync } = require('../json-file-utils')
const {
  assertEvaluatorBudget,
  createBudgetLedger,
  createBudgetPublicView,
  openActionEvaluatorRetry: openActionEvaluatorRetryLedger,
  openActionImageRetry: openActionImageRetryLedger,
  readActionEvaluatorRetries,
  readActionImageRetries,
  reconcileAbandonedProviderReservations,
  recordProviderCall: recordBudgetProviderCall,
  renewBudgetWindow: renewBudgetWindowLedger,
  reserveProviderCall: reserveBudgetProviderCall
} = require('../hatch-pet-agent-budget-ledger')
const { CREATOR_STUDIO_PLUGIN_ID } = require('./constants')
const { isPlainObject, normalizeText } = require('./provider-errors')

const createBudgetOperations = ({ pluginService, getStoredConfig, recordLog }) => {
  const liveProviderReservations = new Set()
  const reservationKey = (runId, reservationId) => `${String(runId || '')}:${String(reservationId || '')}`

  const resolveBudgetLedger = ({ runId, supplied, limits, preferPersisted = false }) => {
    if (supplied && !preferPersisted) return supplied
    const normalizedRunId = String(runId || '').trim()
    if (!/^[a-zA-Z0-9][a-zA-Z0-9_-]{0,127}$/.test(normalizedRunId)) {
      // preferPersisted 只是"尽量用磁盘最新值"的优化，runId 不合法时退回调用方快照。
      if (supplied) return supplied
      throw new Error('Hatch-pet budget runId is invalid')
    }
    const dataDir = pluginService.getPluginCreatorDataDir(CREATOR_STUDIO_PLUGIN_ID)
    const ledgerPath = path.join(dataDir, 'runs', normalizedRunId, 'budgets', 'ledger.json')
    if (!fs.existsSync(ledgerPath)) return supplied || createBudgetLedger({ limits })
    let stored
    try {
      stored = JSON.parse(fs.readFileSync(ledgerPath, 'utf8'))
    } catch (_) {
      throw new Error('Hatch-pet budget ledger is invalid')
    }
    if (stored?.version !== 1 || !Number.isFinite(stored?.startedAtMs) || !isPlainObject(stored?.usage) || !isPlainObject(stored?.reservations)) {
      throw new Error('Hatch-pet budget ledger is invalid')
    }
    const baseline = createBudgetLedger({ limits, startedAtMs: stored.startedAtMs })
    const restoredReservations = Object.freeze(Object.fromEntries(
      Object.entries(stored.reservations)
        .filter(([reservationId, reservation]) => (
          /^provider-[1-9][0-9]*$/.test(reservationId) &&
          reservation?.type === 'provider'
        ))
        .map(([reservationId, reservation]) => [reservationId, Object.freeze({
          type: 'provider',
          timeoutMs: Math.max(0, Number(reservation.timeoutMs) || 0),
          reservedAtMs: Math.max(baseline.startedAtMs, Number(reservation.reservedAtMs) || baseline.startedAtMs)
        })])
    ))
    const restoredUsageProviderCalls = Math.max(0, Number(stored.usage.providerCalls) || 0)
    // 恢复预约序号：优先用持久化值；旧账本没有该字段时，从已消耗计数 +
    // 存活预约的最大序号推导，保证重启后新预约 ID 不复用。
    const reservationIndices = Object.keys(restoredReservations)
      .map((reservationId) => Number(reservationId.slice('provider-'.length)))
      .filter(Number.isFinite)
    const storedSequence = Number(stored.reservationSequence)
    const restoredSequence = Math.max(
      Number.isFinite(storedSequence) ? Math.max(0, Math.trunc(storedSequence)) : 0,
      restoredUsageProviderCalls + reservationIndices.length,
      ...(reservationIndices.length ? reservationIndices : [0])
    )
    const restored = Object.freeze({
      ...baseline,
      activeWindowStartedAtMs: Math.max(baseline.startedAtMs, Number(stored.activeWindowStartedAtMs) || baseline.startedAtMs),
      windowVersion: Math.max(1, Math.trunc(Number(stored.windowVersion) || 1)),
      renewalCount: Math.max(0, Math.trunc(Number(stored.renewalCount) || 0)),
      lastRenewedAtMs: stored.lastRenewedAtMs === null || stored.lastRenewedAtMs === undefined || stored.lastRenewedAtMs === ''
        ? null
        : (Number.isFinite(Number(stored.lastRenewedAtMs)) ? Math.max(baseline.startedAtMs, Number(stored.lastRenewedAtMs)) : null),
      lastRenewalReason: normalizeText(stored.lastRenewalReason, 80),
      reservationSequence: restoredSequence,
      actionEvaluatorRetries: readActionEvaluatorRetries(stored.actionEvaluatorRetries),
      actionImageRetries: readActionImageRetries(stored.actionImageRetries),
      usage: Object.freeze({
        ...baseline.usage,
        providerCalls: restoredUsageProviderCalls,
        providerFailures: Math.max(0, Number(stored.usage.providerFailures) || 0),
        lastProviderCode: normalizeText(stored.usage.lastProviderCode, 80),
        plannerCalls: Math.max(0, Number(stored.usage.plannerCalls) || 0),
        evaluatorCalls: Math.max(0, Number(stored.usage.evaluatorCalls) || 0),
        estimatedCost: Math.max(0, Number(stored.usage.estimatedCost) || 0),
        costKnown: stored.usage.costKnown !== false
      }),
      reservations: restoredReservations
    })
    return reconcileAbandonedProviderReservations(restored, {
      preserveReservationIds: Object.keys(restored.reservations).filter((reservationId) => liveProviderReservations.has(reservationKey(normalizedRunId, reservationId)))
    })
  }

  const persistBudgetLedger = ({ runId, ledger }) => {
    const normalizedRunId = String(runId || '').trim()
    if (!/^[a-zA-Z0-9][a-zA-Z0-9_-]{0,127}$/.test(normalizedRunId)) throw new Error('Hatch-pet budget runId is invalid')
    const dataDir = pluginService.getPluginCreatorDataDir(CREATOR_STUDIO_PLUGIN_ID)
    const ledgerPath = path.join(dataDir, 'runs', normalizedRunId, 'budgets', 'ledger.json')
    fs.mkdirSync(path.dirname(ledgerPath), { recursive: true })
    const temporaryPath = `${ledgerPath}.tmp-${process.pid}-${Date.now()}-${Math.random().toString(16).slice(2)}`
    try {
      fs.writeFileSync(temporaryPath, `${JSON.stringify(ledger, null, 2)}\n`)
      renameWithWindowsRetrySync(temporaryPath, ledgerPath)
    } finally {
      try {
        if (fs.existsSync(temporaryPath)) fs.unlinkSync(temporaryPath)
      } catch (_) {}
    }
  }

  const openActionImageRetry = ({ runId, retryId, actionId } = {}) => {
    const ledger = resolveBudgetLedger({ runId, limits: getStoredConfig().budgets })
    const opened = openActionImageRetryLedger(ledger, { retryId, actionId })
    if (opened === ledger) return null
    persistBudgetLedger({ runId, ledger: opened })
    return { runId, retryId, actionId }
  }

  const openActionEvaluatorRetry = ({ runId, retryId, actionId } = {}) => {
    const ledger = resolveBudgetLedger({ runId, limits: getStoredConfig().budgets })
    const opened = openActionEvaluatorRetryLedger(ledger, { retryId, actionId })
    if (opened === ledger) return null
    persistBudgetLedger({ runId, ledger: opened })
    return { runId, retryId, actionId }
  }

  const reserveProviderCall = ({ runId, timeoutMs, actionImageRetry, actionEvaluatorRetry } = {}) => {
    const config = getStoredConfig()
    const ledger = resolveBudgetLedger({ runId, limits: config.budgets })
    const reservation = reserveBudgetProviderCall(ledger, { timeoutMs, actionImageRetry })
    // Generated Creator assets require a downstream visual evaluation. Refuse
    // paid generation when that stage is already unable to admit any call.
    assertEvaluatorBudget(ledger, { actionEvaluatorRetry: actionEvaluatorRetry?.runId === runId ? actionEvaluatorRetry : undefined })
    persistBudgetLedger({ runId, ledger: reservation.ledger })
    liveProviderReservations.add(reservationKey(runId, reservation.reservationId))
    return {
      reservationId: reservation.reservationId,
      budgetLedger: reservation.ledger,
      budget: createBudgetPublicView(reservation.ledger)
    }
  }

  const recordProviderCall = ({ runId, reservationId, budgetLedger, ok = false, code = '', estimatedCost = null } = {}) => {
    const config = getStoredConfig()
    // 结算以磁盘最新账本为准：预约到结算之间可能有 planner/evaluator 记账落盘，
    // 直接持久化调用方在预约时刻的快照会覆盖这些增量。仅当磁盘账本已不含该
    // 预约（如跨实例恢复）时才回退到调用方快照。
    let ledger = resolveBudgetLedger({ runId, supplied: budgetLedger, limits: config.budgets, preferPersisted: true })
    if (!ledger.reservations?.[reservationId] && budgetLedger?.reservations?.[reservationId]) {
      ledger = budgetLedger
    }
    liveProviderReservations.delete(reservationKey(runId, reservationId))
    const recorded = recordBudgetProviderCall(ledger, reservationId, { ok, code, estimatedCost })
    persistBudgetLedger({ runId, ledger: recorded })
    return {
      budgetLedger: recorded,
      budget: createBudgetPublicView(recorded)
    }
  }

  const renewBudgetWindow = ({ runId, reason = 'recovery', force = false } = {}) => {
    const config = getStoredConfig()
    const ledger = resolveBudgetLedger({ runId, limits: config.budgets, preferPersisted: true })
    const renewed = renewBudgetWindowLedger(ledger, { reason, force })
    if (renewed === ledger) {
      return { runId: normalizeText(runId, 128), renewed: false, budgetLedger: ledger, budget: createBudgetPublicView(ledger) }
    }
    persistBudgetLedger({ runId, ledger: renewed })
    recordLog({ level: 'info', event: 'hatch-pet.budget.window-renewed', message: 'Hatch-pet recovery budget window renewed', details: { runId: normalizeText(runId, 128), windowVersion: renewed.windowVersion, reason: normalizeText(reason, 80) } })
    return { runId: normalizeText(runId, 128), renewed: true, budgetLedger: renewed, budget: createBudgetPublicView(renewed) }
  }

  const getBudget = (runId) => {
    const config = getStoredConfig()
    const ledger = resolveBudgetLedger({ runId, limits: config.budgets })
    return {
      runId: normalizeText(runId, 128),
      budget: createBudgetPublicView(ledger),
    }
  }

  return {
    getBudget,
    openActionEvaluatorRetry,
    openActionImageRetry,
    persistBudgetLedger,
    recordProviderCall,
    renewBudgetWindow,
    reserveProviderCall,
    resolveBudgetLedger
  }
}

module.exports = {
  createBudgetOperations
}
