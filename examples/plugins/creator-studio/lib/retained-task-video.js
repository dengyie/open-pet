const crypto = require('node:crypto')
const fs = require('node:fs')
const path = require('node:path')

const invalid = reason => Object.assign(new Error(`Retained task video refused: ${reason}`), { code: 'video_recovery_invalid', retryable: false })
const hash = file => crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex')

// A past QA replay can retain the exact successful task after upstream expiry.
// It supplies bytes only; its old scores/acceptance are never reused here.
const findRetainedTaskVideo = ({ dataDir, runId, taskId, manifest }) => {
  const root = fs.realpathSync(dataDir)
  const runRoot = path.join(root, 'runs', runId)
  const checked = relative => {
    if (typeof relative !== 'string' || !relative.startsWith(`runs/${runId}/`) || relative.includes('\\') || relative.split('/').some(p => !p || p === '.' || p === '..')) throw invalid('source path scope')
    const file = path.resolve(root, relative)
    try {
      if (fs.realpathSync(file) !== file || !fs.statSync(file).isFile()) throw new Error('invalid source')
    } catch (_) { throw invalid('source path') }
    return file
  }
  const matches = []
  let visited = 0
  const scan = (directory, depth = 0) => {
    if (!fs.existsSync(directory)) return
    if (depth > 10 || ++visited > 10000) throw invalid('evidence scan bound exceeded')
    if (fs.realpathSync(directory) !== directory) throw invalid('source directory symlink')
    for (const entry of fs.readdirSync(directory, { withFileTypes: true })) {
      if (entry.isSymbolicLink()) continue
      const file = path.join(directory, entry.name)
      if (entry.isDirectory()) { scan(file, depth + 1); continue }
      if (!entry.isFile() || entry.name !== 'execution.json') continue
      let source
      try { source = JSON.parse(fs.readFileSync(file, 'utf8')) } catch (_) { continue }
      if (source.taskId !== taskId || !source.rawVideo) continue
      if (source.schemaVersion !== 1 || source.runId !== runId || source.actionId !== manifest.actionId || source.model !== manifest.model ||
        source.providerTaskSha256 !== manifest.providerTaskSha256 || source.canonicalReference?.sha256 !== manifest.canonicalReference?.sha256 ||
        source.prompt?.sha256 !== manifest.prompt?.sha256 || source.reference?.sha256 !== manifest.reference?.sha256 || JSON.stringify(source.processing) !== JSON.stringify(manifest.processing)) throw invalid('task evidence binding changed')
      const raw = source.rawVideo
      if (!/^[a-f0-9]{64}$/.test(String(raw.sha256 || '')) || !Number.isInteger(raw.byteLength) || raw.byteLength < 1) throw invalid('download binding missing')
      const rawPath = checked(raw.relativePath)
      if (hash(rawPath) !== raw.sha256 || fs.statSync(rawPath).size !== raw.byteLength || hash(checked(source.prompt.relativePath)) !== source.prompt.sha256 || hash(checked(source.reference.relativePath)) !== source.reference.sha256) throw invalid('retained bytes changed')
      matches.push({ rawVideo: raw, manifestPath: file, manifestSha256: hash(file) })
    }
  }
  scan(path.join(runRoot, 'qa'))
  scan(path.join(runRoot, 'candidates', manifest.actionId))
  if (new Set(matches.map(item => item.rawVideo.sha256)).size > 1) throw invalid('ambiguous retained video')
  return matches[0] || null
}

module.exports = { findRetainedTaskVideo }
