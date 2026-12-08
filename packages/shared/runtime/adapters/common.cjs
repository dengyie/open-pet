// @ts-check

/**
 * @typedef {import('../../../../apps/desktop/src/shared/openpet-contracts.ts').JsonValue} JsonValue
 * @typedef {import('../../../../apps/desktop/src/shared/openpet-contracts.ts').JsonObject} JsonObject
 */

const DEFAULT_LOOPBACK_HOST = '127.0.0.1'
const MAX_JSON_VIEW_DEPTH = 16

/**
 * @param {unknown} value
 * @returns {Record<string, any>}
 */
const toRecord = (value) => (
  value && typeof value === 'object' && !Array.isArray(value)
    ? /** @type {Record<string, any>} */ (value)
    : {}
)

/**
 * @param {unknown} value
 * @returns {number}
 */
const toNonNegativeInteger = (value) => {
  const numberValue = Number(value)
  return Number.isFinite(numberValue) ? Math.max(0, Math.round(numberValue)) : 0
}

/**
 * @param {unknown} value
 * @returns {number}
 */
const toFiniteNumber = (value) => {
  const numberValue = Number(value)
  return Number.isFinite(numberValue) ? numberValue : 0
}

/**
 * @param {unknown} value
 * @returns {value is Record<string, unknown>}
 */
const isPlainObject = (value) => {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false
  const prototype = Object.getPrototypeOf(value)
  return prototype === Object.prototype || prototype === null
}

/**
 * @param {unknown} value
 * @param {{ depth?: number, seen?: WeakSet<object> }} [state]
 * @returns {JsonValue | undefined}
 */
const createJsonValueView = (value, state = {}) => {
  const depth = state.depth || 0
  const seen = state.seen || new WeakSet()
  if (value == null || typeof value === 'string' || typeof value === 'boolean') return value
  if (typeof value === 'number') return Number.isFinite(value) ? value : null
  if (typeof value === 'bigint' || typeof value === 'function' || typeof value === 'symbol' || typeof value === 'undefined') {
    return undefined
  }
  if (depth >= MAX_JSON_VIEW_DEPTH) return undefined
  if (Array.isArray(value)) {
    return value.flatMap((entry) => {
      const normalizedEntry = createJsonValueView(entry, { depth: depth + 1, seen })
      return normalizedEntry === undefined ? [] : [normalizedEntry]
    })
  }
  if (!isPlainObject(value)) return undefined
  if (seen.has(value)) return undefined
  seen.add(value)
  const entries = Object.entries(value).flatMap(([key, entryValue]) => {
    const normalizedValue = createJsonValueView(entryValue, { depth: depth + 1, seen })
    return normalizedValue === undefined ? [] : [[key, normalizedValue]]
  })
  seen.delete(value)
  return Object.fromEntries(entries)
}

/**
 * @param {unknown} value
 * @returns {JsonValue[]}
 */
const toJsonValueArray = (value) => (
  Array.isArray(value)
    ? value.flatMap((entry) => {
      const normalizedEntry = createJsonValueView(entry)
      return normalizedEntry === undefined ? [] : [normalizedEntry]
    })
    : []
)

/**
 * @param {unknown} value
 * @returns {JsonObject}
 */
const createJsonObjectView = (value) => {
  const normalizedValue = createJsonValueView(value)
  return normalizedValue && typeof normalizedValue === 'object' && !Array.isArray(normalizedValue)
    ? normalizedValue
    : {}
}

/**
 * @param {unknown[]} items
 * @returns {string[]}
 */
const uniqueStrings = (items) => {
  /** @type {string[]} */
  const values = []
  for (const item of Array.isArray(items) ? items : []) {
    if (typeof item !== 'string' || !item || values.includes(item)) continue
    values.push(item)
  }
  return values
}

/**
 * @param {unknown} value
 * @returns {string}
 */
const toViewString = (value) => (typeof value === 'string' ? value : '')

module.exports = {
  DEFAULT_LOOPBACK_HOST,
  MAX_JSON_VIEW_DEPTH,
  toRecord,
  toNonNegativeInteger,
  toFiniteNumber,
  isPlainObject,
  createJsonValueView,
  toJsonValueArray,
  createJsonObjectView,
  uniqueStrings,
  toViewString
}
