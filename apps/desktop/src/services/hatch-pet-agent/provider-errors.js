/**
 * Pure text/error sanitization helpers and structured provider error classifiers
 * for Hatch-pet capability, planning, evaluation, and shadow decision calls.
 */

const { sanitizeLogText } = require('../log-safety')
const {
  HATCH_PET_DECISION_TOOL_NAME,
  HATCH_PET_SPRITE_PLAN_TOOL_NAME
} = require('./constants')

const isPlainObject = (value) => value && typeof value === 'object' && !Array.isArray(value)

const normalizeText = (value, maxChars = 2000) => String(value || '')
  .replace(/[\u0000-\u001f\u007f]/g, ' ')
  .replace(/\s+/g, ' ')
  .trim()
  .slice(0, maxChars)

const sanitizeErrorMessage = (error) => sanitizeLogText(error?.message || error || 'Unknown error', { maxChars: 240 })

const getCompletionCause = (error) => error?.details?.completionError && error.cause instanceof Error ? error.cause : error

const isProviderToolResponseError = (error) => error?.name === 'ProviderResponseParseError' ||
  error?.completionError?.category === 'tool_arguments' ||
  error?.completionError?.category === 'provider_invalid_response'

const getStructuredRepairReason = (error) => {
  if (error?.completionError?.category === 'tool_arguments') return 'Provider did not return valid tool arguments'
  if (error?.completionError?.category === 'provider_invalid_response') return 'Provider returned an invalid response'
  return error.message
}

const createInvalidSpriteEvaluationError = (message) => Object.assign(
  new Error(`Invalid sprite evaluation: ${message}`),
  { code: 'invalid_sprite_evaluation' }
)

const isInvalidModelDecisionError = (error) => {
  const message = error?.message || ''
  return isProviderToolResponseError(error) ||
    /^Invalid hatch-pet decision:/.test(message) ||
    message === `AI provider did not return required tool call: ${HATCH_PET_DECISION_TOOL_NAME}` ||
    message === `AI provider returned invalid tool arguments for ${HATCH_PET_DECISION_TOOL_NAME}`
}

const isInvalidSpriteEvaluationError = (error) => {
  const message = error?.message || ''
  return isProviderToolResponseError(error) ||
    error?.code === 'invalid_sprite_evaluation' ||
    /^Invalid sprite evaluation:/.test(message) ||
    message === 'AI provider did not return required tool call: hatch_pet_sprite_evaluation' ||
    message === 'AI provider returned invalid tool arguments for hatch_pet_sprite_evaluation'
}

const TRANSIENT_STRUCTURED_PROVIDER_CODES = new Set([
  'ECONNABORTED',
  'ECONNREFUSED',
  'ECONNRESET',
  'EHOSTUNREACH',
  'ENETDOWN',
  'ENETUNREACH',
  'EPIPE',
  'ETIMEDOUT',
  'UND_ERR_CONNECT_TIMEOUT',
  'UND_ERR_HEADERS_TIMEOUT',
  'UND_ERR_SOCKET'
])

const getStructuredProviderStatus = (error) => Number(error?.providerStatus ??
  (error?.completionError?.category === 'provider_http' ? error.completionError.upstreamStatus : undefined))

const getStructuredRetryLogDetails = (cause) => ({
  errorName: normalizeText(cause?.name, 80),
  providerStatus: Math.max(0, getStructuredProviderStatus(cause) || 0),
  providerCode: normalizeText(cause?.providerCode || cause?.completionError?.category || cause?.cause?.code || cause?.code, 80)
})

const isTransientStructuredProviderError = (error) => {
  if (error?.name === 'TimeoutError' || error?.completionError?.category === 'provider_timeout') return true
  const providerStatus = getStructuredProviderStatus(error)
  if (Number.isFinite(providerStatus) && providerStatus > 0) {
    return providerStatus === 408 || (providerStatus >= 500 && providerStatus <= 599)
  }
  const transportCode = String(error?.cause?.code || error?.code || '').trim().toUpperCase()
  if (TRANSIENT_STRUCTURED_PROVIDER_CODES.has(transportCode)) return true
  const message = String(error?.message || error || '').trim().toLowerCase()
  return message.includes('fetch failed') ||
    message.includes('connection reset') ||
    message.includes('socket closed') ||
    message.includes('network connection') ||
    message.includes('timed out')
}

const createInvalidSpritePlanError = (message) => {
  const error = new Error(`Invalid sprite plan: ${message}`)
  error.code = 'invalid_sprite_plan'
  return error
}

const isInvalidSpritePlanError = (error) => {
  const message = error?.message || ''
  return isProviderToolResponseError(error) ||
    error?.code === 'invalid_sprite_plan' ||
    /^Invalid sprite plan:/.test(message) ||
    message === `AI provider did not return required tool call: ${HATCH_PET_SPRITE_PLAN_TOOL_NAME}` ||
    message === `AI provider returned invalid tool arguments for ${HATCH_PET_SPRITE_PLAN_TOOL_NAME}`
}

module.exports = {
  createInvalidSpriteEvaluationError,
  createInvalidSpritePlanError,
  getCompletionCause,
  getStructuredProviderStatus,
  getStructuredRepairReason,
  getStructuredRetryLogDetails,
  isInvalidModelDecisionError,
  isInvalidSpriteEvaluationError,
  isInvalidSpritePlanError,
  isPlainObject,
  isProviderToolResponseError,
  isTransientStructuredProviderError,
  normalizeText,
  sanitizeErrorMessage
}
