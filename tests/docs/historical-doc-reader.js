const fs = require('node:fs')
const path = require('node:path')

const repoRoot = path.resolve(__dirname, '../..')

// The older live-docs suites are retained as archive invariants. Redirect only
// their former current-doc paths to the dated snapshots so they cannot turn
// historical wording into a current documentation contract.
const historicalPaths = new Map([
  ['docs/README.md', 'docs/README-map-2026-12-08.md'],
  ['docs/HANDOFF.md', 'docs/HANDOFF-history-2026-12-08.md'],
  ['docs/TODO.md', 'docs/TODO-history-2026-12-08.md'],
  ['docs/development-summary.md', 'docs/development-summary-history-2026-12-08.md'],
  ['docs/project-status-review.md', 'docs/project-status-review-history-2026-12-08.md'],
  ['docs/project-context.json', 'docs/project-context-history-2026-12-08.json'],
  ['docs/jishuwendang.md', 'docs/jishuwendang-history-2026-10-29.md'],
  ['docs/release-checklist.md', 'docs/release-checklist-history-2026-10-27.md']
])

const resolveHistoricalPath = (inputPath) => {
  const absolutePath = path.resolve(inputPath)
  const relativePath = path.relative(repoRoot, absolutePath).split(path.sep).join('/')
  const historicalPath = historicalPaths.get(relativePath)
  return historicalPath ? path.join(repoRoot, historicalPath) : absolutePath
}

const readHistoricalFileSync = (inputPath, ...args) =>
  fs.readFileSync(resolveHistoricalPath(inputPath), ...args)

module.exports = { readHistoricalFileSync }
