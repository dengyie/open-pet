const path = require('path')
const { sanitizeCreativeBrief } = require('../lib/openpet-prompt-builder')
const { toDataRelativePath } = require('./studio-http-helpers')

const escapeRegExp = (value) => String(value).replace(/[.*+?^${}()|[\]\\]/g, '\\$&')

/**
 * Redacts absolute `dataDir` paths inside a log string, converting contained
 * paths to data-relative paths and remaining root occurrences to `OPENPET_DATA_DIR`.
 */
const toPublicLogString = ({ dataDir, value }) => {
  const text = String(value || '')
  if (!dataDir || !text) return text
  if (path.isAbsolute(text)) {
    const relative = toDataRelativePath({ dataDir, targetPath: text })
    if (relative) return relative
  }
  const normalizedRoot = path.resolve(String(dataDir)).split(path.sep).join('/')
  const normalizedText = text.replace(/\\/g, '/')
  const rootPattern = new RegExp(escapeRegExp(normalizedRoot), process.platform === 'win32' ? 'gi' : 'g')
  return rootPattern.test(normalizedText)
    ? normalizedText.replace(rootPattern, 'OPENPET_DATA_DIR')
    : text
}

/**
 * Redacts filesystem paths and sensitive brief/secret tokens from a string.
 */
const createPublicText = ({ dataDir, value }) => sanitizeCreativeBrief(toPublicLogString({ dataDir, value }))

/**
 * Recursively sanitizes strings inside arrays and plain objects for public API output.
 */
const createPublicLogValue = ({ dataDir, value }) => {
  if (typeof value === 'string') return createPublicText({ dataDir, value })
  if (Array.isArray(value)) return value.map((entry) => createPublicLogValue({ dataDir, value: entry }))
  if (value && typeof value === 'object') {
    return Object.fromEntries(Object.entries(value).map(([key, entry]) => [
      key,
      createPublicLogValue({ dataDir, value: entry })
    ]))
  }
  return value
}

const createPublicLogEntry = ({ dataDir, entry }) => createPublicLogValue({ dataDir, value: entry })

const createPublicTextList = ({ dataDir, values = [] }) => (
  Array.isArray(values)
    ? values.map((value) => createPublicText({ dataDir, value })).filter(Boolean)
    : []
)

const isDeveloperMode = (url) => String(url?.searchParams?.get('developer') || '').trim() === '1'

module.exports = {
  toPublicLogString,
  createPublicText,
  createPublicLogValue,
  createPublicLogEntry,
  createPublicTextList,
  isDeveloperMode
}
