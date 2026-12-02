const fs = require('node:fs')
const path = require('node:path')
const crypto = require('node:crypto')
const { buildNativeVideoPet, resolveRetainedVideoSources } = require('./native-video-pet-builder')
const { acquireNativePlaybackLock } = require('./native-playback-lock')
const { isPathInsideRoot, renameWithWindowsRetrySync, rmWithWindowsRetrySync } = require('./fs-utils')

const hash = file => crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex')
const inFlight = new Map()

// Runtime conversion only. Video appearance is trusted; no visual scores or
// pixel similarity checks participate in selecting the playback format.
const prepareVideoPlayback = async ({ dataDir, run, playbackFormat, build = buildNativeVideoPet } = {}) => {
  if (playbackFormat && !['openpet-video-native-v1', 'codex-atlas-v1'].includes(playbackFormat)) throw new Error('Unknown pet playback format')
  if (playbackFormat === 'codex-atlas-v1') return null
  const sources = resolveRetainedVideoSources({ dataDir, runId: run.runId })
  if (!sources) {
    if (playbackFormat) throw new Error('Run has no complete retained video source set for native playback export')
    return null
  }
  const root = fs.realpathSync(dataDir)
  const runRoot = path.join(root, 'runs', run.runId)
  const checked = file => {
    const real = fs.realpathSync(file)
    if (!isPathInsideRoot(runRoot, real) || !fs.statSync(real).isFile()) throw new Error('Native playback artifact must be a file owned by this run')
    return real
  }
  const manifest = JSON.parse(fs.readFileSync(checked(run.artifacts?.petJson), 'utf8'))
  if (manifest.actions?.some(action => !sources[action.id])) {
    if (playbackFormat) throw new Error('Native playback requires retained videos for every published action')
    return null
  }
  const fingerprint = crypto.createHash('sha256').update(JSON.stringify({ version: 11, manifest,
    sources: Object.entries(sources).sort(([a], [b]) => a.localeCompare(b)).map(([id, source]) => ({ id,
      sha256: source.sha256, candidateId: source.candidateId, referenceSha256: source.referencePath ? hash(source.referencePath) : '',
      identityReferenceSha256: source.identityReferencePath ? hash(source.identityReferencePath) : '',
      mirror: Boolean(source.mirror), backgroundColor: source.backgroundColor || '', motionPolicy: source.motionPolicy || '' }))
  })).digest('hex')
  const cacheDir = path.join(runRoot, 'native')
  fs.mkdirSync(cacheDir, { recursive: true })
  if (fs.realpathSync(cacheDir) !== cacheDir) throw new Error('Native playback output directory must remain inside its run')
  const index = path.join(cacheDir, `playback-${fingerprint}.json`)
  let cacheWarningReported = false
  const readCache = () => {
    if (!fs.existsSync(index)) return null
    try {
      const cached = JSON.parse(fs.readFileSync(checked(index), 'utf8'))
      if (cached.fingerprint !== fingerprint || !cached.assetHashes?.['pet.json'] ||
        hash(checked(cached.bundlePath)) !== cached.sha256 ||
        Object.entries(cached.assetHashes).some(([name, digest]) => hash(checked(path.join(cached.packageDir, name))) !== digest)) {
        throw new Error('Native playback cache is incomplete or changed')
      }
      return cached
    } catch (_) {
      // Sources were verified above. A derived cache cannot permanently block
      // import; rebuild without trusting or deleting any paths from its index.
      if (!cacheWarningReported) console.warn('Native playback cache unavailable; rebuilding from verified retained sources')
      cacheWarningReported = true
      return null
    }
  }
  const cached = readCache()
  if (cached) return cached
  if (inFlight.has(index)) return inFlight.get(index)
  const work = (async () => {
    const lockPath = `${index}.lock`
    const releaseLock = acquireNativePlaybackLock(lockPath)
    const outputRelativeDir = `runs/${run.runId}/native/pb-${fingerprint.slice(0, 12)}-${crypto.randomUUID().slice(0, 8)}`
    const outputDir = path.join(root, outputRelativeDir)
    const temporary = `${index}.tmp-${crypto.randomUUID().slice(0, 8)}`
    try {
      const completed = readCache()
      if (completed) return completed
      const result = await build({ dataDir: root, runId: run.runId, manifest, sources,
        outputRelativeDir, onProgress: () => {} })
      const assetHashes = Object.fromEntries(fs.readdirSync(result.packageDir).map(name => [name, hash(checked(path.join(result.packageDir, name)))]))
      const cached = { ...result, fingerprint, assetHashes, playbackFormat: 'openpet-video-native-v1' }
      fs.writeFileSync(temporary, JSON.stringify(cached, null, 2) + '\n')
      renameWithWindowsRetrySync(temporary, index)
      return cached
    } catch (error) {
      // Only this attempt's newly allocated conversion is disposable. Paid
      // videos, accepted frames and previous published caches stay outside it.
      try {
        if (fs.existsSync(outputDir) && isPathInsideRoot(cacheDir, fs.realpathSync(outputDir)) && fs.lstatSync(outputDir).isDirectory()) {
          console.error('Removing incomplete native playback output:', outputDir, '(regenerable conversion only)')
          rmWithWindowsRetrySync(outputDir, { recursive: true, force: false })
        }
        if (fs.existsSync(temporary)) fs.unlinkSync(temporary)
      } catch (cleanupError) {
        console.warn('Native playback conversion cleanup is pending:', cleanupError.code || 'cleanup_failed')
      }
      throw error
    } finally {
      try { releaseLock() } catch (error) {
        console.warn('Native playback lock cleanup is pending:', error.code || 'cleanup_failed')
      }
    }
  })()
  inFlight.set(index, work)
  try { return await work } finally { inFlight.delete(index) }
}

module.exports = { prepareVideoPlayback }
