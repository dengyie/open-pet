// Produce the retained run asset inventory used by recovery.

const path = require('path')
const fs = require('fs')
const { sha256File } = require('./generation-records')

const createQualityFirstRecoveryBundle = async ({ dataDir, run, actionResults = {}, reason = 'idle_generation_failed' } = {}) => {
  const root = path.resolve(String(dataDir || ''))
  const runId = String(run?.runId || '').trim()
  if (!/^[a-zA-Z0-9][a-zA-Z0-9_-]{0,127}$/.test(runId)) throw new Error('Quality-first recovery runId is invalid')
  const runDir = path.resolve(root, 'runs', runId)
  if (!runDir.startsWith(`${root}${path.sep}`) || !fs.existsSync(runDir)) throw new Error('Quality-first recovery run does not exist')
  const files = []
  const visit = (directory) => {
    for (const entry of fs.readdirSync(directory, { withFileTypes: true })) {
      const absolutePath = path.join(directory, entry.name)
      if (entry.isSymbolicLink()) continue
      if (entry.isDirectory()) {
        if (path.relative(runDir, absolutePath).split(path.sep)[0] === 'recovery') continue
        visit(absolutePath)
        continue
      }
      if (!entry.isFile()) continue
      const relativePath = path.relative(root, absolutePath).split(path.sep).join('/')
      const stat = fs.statSync(absolutePath)
      files.push({ relativePath, sha256: sha256File(absolutePath), byteSize: stat.size })
    }
  }
  visit(runDir)
  files.sort((left, right) => left.relativePath.localeCompare(right.relativePath))
  const relativePath = `runs/${runId}/recovery/recovery.json`
  const outputPath = path.resolve(root, relativePath)
  fs.mkdirSync(path.dirname(outputPath), { recursive: true })
  const manifest = {
    version: 1,
    runId,
    reason: String(reason || 'idle_generation_failed').slice(0, 160),
    planHash: String(run?.qualityFirst?.planHash || '').slice(0, 128),
    createdAt: new Date().toISOString(),
    importable: false,
    actionResults,
    files
  }
  const temporaryPath = `${outputPath}.tmp-${process.pid}-${Date.now()}-${Math.random().toString(16).slice(2)}`
  try {
    fs.writeFileSync(temporaryPath, `${JSON.stringify(manifest, null, 2)}\n`)
    fs.renameSync(temporaryPath, outputPath)
  } finally {
    try {
      if (fs.existsSync(temporaryPath)) fs.unlinkSync(temporaryPath)
    } catch (_) {}
  }
  return {
    reason: manifest.reason,
    relativePath,
    sha256: sha256File(outputPath),
    byteSize: fs.statSync(outputPath).size,
    assetCount: files.length
  }
}

module.exports = {
  createQualityFirstRecoveryBundle
}
