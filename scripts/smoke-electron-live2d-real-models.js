#!/usr/bin/env node
'use strict'

const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')
const { spawn } = require('node:child_process')

const DEFAULT_REPO_ROOT = path.resolve(__dirname, '..')
const DEFAULT_TIMEOUT_MS = 180000
const MAX_CAPTURE_CHARS = 96 * 1024

const CUBISM_CORE_URL = 'https://cubism.live2d.com/sdk-web/cubismcore/live2dcubismcore.min.js'
const LIVE2D_SAMPLES_BASE = 'https://raw.githubusercontent.com/Live2D/CubismWebSamples/develop/Samples/Resources'
const SPINE_SAMPLES_BASE = 'https://raw.githubusercontent.com/EsotericSoftware/spine-runtimes/4.2/spine-ts/assets'

const REAL_MODEL_CATALOG = Object.freeze([
  Object.freeze({
    id: 'mao',
    label: 'Mao (Live2D Cubism 3/5)',
    kind: 'cubism',
    source: 'live2d-sample',
    cacheFolder: 'Mao',
    sampleName: 'Mao',
    baseUrl: `${LIVE2D_SAMPLES_BASE}/Mao/`,
    artifactName: '01-mao.png',
    minPixels: 500
  }),
  Object.freeze({
    id: 'haru',
    label: 'Haru (Live2D Cubism 3/5 Multi-Tex)',
    kind: 'cubism',
    source: 'live2d-sample',
    cacheFolder: 'Haru',
    sampleName: 'Haru',
    baseUrl: `${LIVE2D_SAMPLES_BASE}/Haru/`,
    artifactName: '02-haru.png',
    minPixels: 500
  }),
  Object.freeze({
    id: 'hiyori',
    label: 'Hiyori (Live2D Cubism 3/5)',
    kind: 'cubism',
    source: 'live2d-sample',
    cacheFolder: 'Hiyori',
    sampleName: 'Hiyori',
    baseUrl: `${LIVE2D_SAMPLES_BASE}/Hiyori/`,
    artifactName: '03-hiyori.png',
    minPixels: 500
  }),
  Object.freeze({
    id: 'spineboy-pro',
    label: 'spineboy-pro (Spine 4.2.22)',
    kind: 'spine',
    source: 'spine-sample',
    cacheFolder: 'spineboy',
    baseUrl: `${SPINE_SAMPLES_BASE}/`,
    files: Object.freeze(['spineboy-pro.json', 'spineboy.atlas', 'spineboy.png']),
    artifactName: '04-spineboy-pro.png',
    minPixels: 500
  }),
  Object.freeze({
    id: 'mix-and-match-pro',
    label: 'mix-and-match-pro (Spine 4.2.22 34-skin)',
    kind: 'spine',
    source: 'spine-sample',
    cacheFolder: 'mix-and-match',
    baseUrl: `${SPINE_SAMPLES_BASE}/`,
    files: Object.freeze(['mix-and-match-pro.json', 'mix-and-match.atlas', 'mix-and-match.png']),
    artifactName: '05-mix-and-match-pro.png',
    minPixels: 500
  }),
  Object.freeze({
    id: 'celestial-circus-pro',
    label: 'celestial-circus-pro (Spine 4.2.22 30-physics)',
    kind: 'spine',
    source: 'spine-sample',
    cacheFolder: 'celestial-circus',
    baseUrl: `${SPINE_SAMPLES_BASE}/`,
    files: Object.freeze(['celestial-circus-pro.json', 'celestial-circus.atlas', 'celestial-circus.png']),
    artifactName: '06-celestial-circus-pro.png',
    minPixels: 500
  }),
  Object.freeze({
    id: 'live2d-open-complex-vtuber',
    label: 'live2d-open-complex-vtuber (MIT Complex)',
    kind: 'open-rig',
    source: 'fixture',
    fixtureFolder: 'live2d-open-complex-vtuber',
    artifactName: '07-live2d-open-complex-vtuber.png',
    minPixels: 500
  }),
  Object.freeze({
    id: 'community-spine-42-complex',
    label: 'community-spine-42-complex (MIT Spine 4.2 Complex)',
    kind: 'spine',
    source: 'fixture',
    fixtureFolder: 'community-spine-42-complex',
    artifactName: '08-community-spine-42-complex.png',
    minPixels: 500
  })
])

const createTypedError = (message, code, name = 'Error') => Object.assign(new Error(message), {
  code,
  name
})

const usage = () => [
  'Usage: node scripts/smoke-electron-live2d-real-models.js [options]',
  '',
  'Downloads official complex Live2D Cubism 3/5 and Spine 4.2 sample models into a',
  'temporary cache directory (never inside the git repo) and runs real Electron WebGL2',
  'rendering + lifecycle verification alongside complex MIT-original showcase fixtures.',
  '',
  'Options:',
  '  --json                   Print a single structured JSON report to stdout',
  '  --artifacts-dir <dir>    Save PNG screenshots for every verified model',
  '  --cache-dir <dir>        Directory for downloaded real models (default: os.tmpdir()/openpet-real-models-cache)',
  '  --models <a,b,c>         Comma-separated subset of model IDs to test',
  `  --timeout-ms <ms>        Child Electron timeout in ms (default: ${DEFAULT_TIMEOUT_MS})`,
  '  --no-sandbox             Pass --no-sandbox to Electron',
  '  --swiftshader            Pass WebGL2 SwiftShader software raster flags for headless Linux CI',
  '  --help, -h               Show this help message and exit 0'
].join('\n')

const readFlagValue = (argv, index, flag) => {
  const value = argv[index + 1]
  if (!value || value.startsWith('--')) {
    throw createTypedError(`${flag} requires a value`, 'INVALID_ARGS', 'SmokeArgsError')
  }
  return value
}

const parseArgs = (argv = process.argv.slice(2)) => {
  if (!Array.isArray(argv)) {
    throw createTypedError('Arguments must be an array', 'INVALID_ARGS', 'SmokeArgsError')
  }
  const options = {
    json: false,
    artifactsDir: '',
    cacheDir: '',
    models: [],
    timeoutMs: DEFAULT_TIMEOUT_MS,
    noSandbox: false,
    swiftshader: false,
    help: false
  }
  for (let i = 0; i < argv.length; i += 1) {
    const arg = String(argv[i] ?? '')
    if (arg === '--json') options.json = true
    else if (arg === '--no-sandbox') options.noSandbox = true
    else if (arg === '--swiftshader') options.swiftshader = true
    else if (arg === '--help' || arg === '-h') options.help = true
    else if (arg === '--artifacts-dir') {
      options.artifactsDir = readFlagValue(argv, i, arg)
      i += 1
    } else if (arg.startsWith('--artifacts-dir=')) {
      const value = arg.slice('--artifacts-dir='.length)
      if (!value) throw createTypedError('--artifacts-dir requires a value', 'INVALID_ARGS', 'SmokeArgsError')
      options.artifactsDir = value
    } else if (arg === '--cache-dir') {
      options.cacheDir = readFlagValue(argv, i, arg)
      i += 1
    } else if (arg.startsWith('--cache-dir=')) {
      const value = arg.slice('--cache-dir='.length)
      if (!value) throw createTypedError('--cache-dir requires a value', 'INVALID_ARGS', 'SmokeArgsError')
      options.cacheDir = value
    } else if (arg === '--models') {
      const value = readFlagValue(argv, i, arg)
      options.models = value.split(',').map((s) => s.trim().toLowerCase()).filter(Boolean)
      i += 1
    } else if (arg.startsWith('--models=')) {
      const value = arg.slice('--models='.length)
      if (!value) throw createTypedError('--models requires a value', 'INVALID_ARGS', 'SmokeArgsError')
      options.models = value.split(',').map((s) => s.trim().toLowerCase()).filter(Boolean)
    } else if (arg === '--timeout-ms') {
      options.timeoutMs = Number(readFlagValue(argv, i, arg))
      i += 1
    } else if (arg.startsWith('--timeout-ms=')) {
      const raw = arg.slice('--timeout-ms='.length)
      if (!raw) throw createTypedError('--timeout-ms requires a value', 'INVALID_ARGS', 'SmokeArgsError')
      options.timeoutMs = Number(raw)
    } else {
      throw createTypedError(`Unexpected argument: ${arg}`, 'INVALID_ARGS', 'SmokeArgsError')
    }
  }
  if (!Number.isFinite(options.timeoutMs) || options.timeoutMs <= 0) {
    throw createTypedError('--timeout-ms must be a positive number', 'INVALID_ARGS', 'SmokeArgsError')
  }
  options.timeoutMs = Math.round(options.timeoutMs)
  if (options.models.length > 0) {
    const known = new Set(REAL_MODEL_CATALOG.map((m) => m.id))
    const unknown = options.models.filter((id) => !known.has(id))
    if (unknown.length > 0) {
      throw createTypedError(`Unknown model id(s): ${unknown.join(', ')}`, 'INVALID_ARGS', 'SmokeArgsError')
    }
  }
  return options
}

const resolveCacheDir = (override = '') => {
  if (typeof override === 'string' && override.trim()) {
    return path.resolve(override.trim())
  }
  return path.join(os.tmpdir(), 'openpet-real-models-cache')
}

const selectModels = (requestedIds = []) => {
  if (!Array.isArray(requestedIds) || requestedIds.length === 0) {
    return REAL_MODEL_CATALOG.slice()
  }
  const wanted = new Set(requestedIds.map((id) => String(id).trim().toLowerCase()))
  return REAL_MODEL_CATALOG.filter((m) => wanted.has(m.id))
}

const collectCubismFileRefs = (model3Json) => {
  const refs = model3Json?.FileReferences || {}
  const list = []
  const push = (rel) => {
    if (typeof rel === 'string' && rel.trim()) list.push(rel.trim().replace(/\\/g, '/'))
  }
  push(refs.Moc)
  push(refs.Physics)
  push(refs.Pose)
  push(refs.DisplayInfo)
  push(refs.UserData)
  for (const tex of refs.Textures || []) push(tex)
  for (const expr of refs.Expressions || []) push(expr?.File)
  if (refs.Motions && typeof refs.Motions === 'object') {
    for (const groupItems of Object.values(refs.Motions)) {
      if (!Array.isArray(groupItems)) continue
      for (const mo of groupItems) {
        push(mo?.File)
        push(mo?.Sound)
      }
    }
  }
  return [...new Set(list)]
}

const buildDownloadPlan = (selectedModels, cacheDir) => {
  const resolvedCache = resolveCacheDir(cacheDir)
  const items = []
  const needsCubismCore = selectedModels.some((m) => m.kind === 'cubism')
  if (needsCubismCore) {
    items.push({
      group: 'core',
      url: CUBISM_CORE_URL,
      destPath: path.join(resolvedCache, 'live2dcubismcore.min.js'),
      required: true
    })
  }
  for (const entry of selectedModels) {
    if (entry.source === 'live2d-sample') {
      items.push({
        group: entry.id,
        url: `${entry.baseUrl}${entry.sampleName}.model3.json`,
        destPath: path.join(resolvedCache, entry.cacheFolder, `${entry.sampleName}.model3.json`),
        required: true
      })
    } else if (entry.source === 'spine-sample') {
      for (const fileName of entry.files) {
        items.push({
          group: entry.id,
          url: `${entry.baseUrl}${fileName}`,
          destPath: path.join(resolvedCache, entry.cacheFolder, fileName),
          required: true
        })
      }
    }
  }
  return items
}

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms))

const isNonEmptyFile = (filePath) => {
  try {
    return Boolean(filePath && fs.existsSync(filePath) && fs.statSync(filePath).isFile() && fs.statSync(filePath).size > 0)
  } catch {
    return false
  }
}

const downloadWithRetry = async (url, destPath, { retries = 3, timeoutMs = 30000, fetchImpl = globalThis.fetch } = {}) => {
  if (isNonEmptyFile(destPath)) return { skipped: true, destPath }
  if (typeof fetchImpl !== 'function') {
    throw createTypedError('global fetch is unavailable for downloading real models', 'FETCH_UNAVAILABLE')
  }
  fs.mkdirSync(path.dirname(destPath), { recursive: true })
  let lastError = null
  for (let attempt = 1; attempt <= retries; attempt += 1) {
    const controller = new AbortController()
    const timer = setTimeout(() => controller.abort(), timeoutMs)
    timer.unref?.()
    try {
      const res = await fetchImpl(url, {
        headers: { 'User-Agent': 'openpet-real-models-e2e' },
        signal: controller.signal
      })
      if (!res.ok) {
        throw new Error(`HTTP ${res.status} for ${url}`)
      }
      const arrBuf = await res.arrayBuffer()
      const buf = Buffer.from(arrBuf)
      if (buf.length === 0) {
        throw new Error(`Empty response body for ${url}`)
      }
      const tmpPath = `${destPath}.tmp-${process.pid}-${Date.now()}`
      fs.writeFileSync(tmpPath, buf)
      fs.renameSync(tmpPath, destPath)
      return { skipped: false, destPath, bytes: buf.length }
    } catch (err) {
      lastError = err
      if (attempt < retries) {
        await sleep(500 * attempt)
      }
    } finally {
      clearTimeout(timer)
    }
  }
  throw createTypedError(
    `Failed to download ${url} after ${retries} attempts: ${lastError?.message || lastError}`,
    'MODEL_DOWNLOAD_FAILED'
  )
}

const ensureRealModelAssets = async (selectedModels, cacheDir, { fetchImpl = globalThis.fetch } = {}) => {
  const resolvedCache = resolveCacheDir(cacheDir)
  fs.mkdirSync(resolvedCache, { recursive: true })
  const plan = buildDownloadPlan(selectedModels, resolvedCache)
  for (const item of plan) {
    await downloadWithRetry(item.url, item.destPath, { fetchImpl })
  }
  for (const entry of selectedModels) {
    if (entry.source !== 'live2d-sample') continue
    const modelDir = path.join(resolvedCache, entry.cacheFolder)
    const model3Path = path.join(modelDir, `${entry.sampleName}.model3.json`)
    const model3Json = JSON.parse(fs.readFileSync(model3Path, 'utf8'))
    const relFiles = collectCubismFileRefs(model3Json)
    for (const rel of relFiles) {
      const normalizedRel = rel.replace(/\\/g, '/')
      if (normalizedRel.startsWith('/') || normalizedRel.split('/').includes('..')) {
        throw createTypedError(`Unsafe relative path in ${model3Path}: ${rel}`, 'INVALID_MODEL_PATH')
      }
      const url = `${entry.baseUrl}${normalizedRel.split('/').map(encodeURIComponent).join('/')}`
      const destPath = path.join(modelDir, normalizedRel)
      await downloadWithRetry(url, destPath, { fetchImpl })
    }
  }
  return {
    corePath: path.join(resolvedCache, 'live2dcubismcore.min.js'),
    cacheDir: resolvedCache
  }
}

const buildInstrumentedCubismCore = (rawCoreCode) => `${rawCoreCode}
;(function (root) {
  var core = root && root.Live2DCubismCore;
  if (!core || !core.Moc || !core.Model || core.__openpetInstrumented) return;
  core.__openpetInstrumented = true;
  var stats = root.__openpetRealCoreStats = {
    mocCreated: 0,
    mocReleased: 0,
    modelCreated: 0,
    modelReleased: 0
  };
  var wrapRelease = function (inst, kind) {
    if (!inst) return inst;
    var released = false;
    var mark = function () {
      if (released) return;
      released = true;
      if (kind === 'moc') stats.mocReleased += 1;
      else stats.modelReleased += 1;
    };
    ['release', '_release'].forEach(function (methodName) {
      var orig = inst[methodName];
      if (typeof orig !== 'function') return;
      try {
        Object.defineProperty(inst, methodName, {
          configurable: true,
          writable: true,
          value: function () {
            mark();
            return orig.apply(this, arguments);
          }
        });
      } catch (_) {}
    });
    return inst;
  };
  var origFromAb = core.Moc.fromArrayBuffer;
  if (typeof origFromAb === 'function') {
    core.Moc.fromArrayBuffer = function () {
      var moc = origFromAb.apply(this, arguments);
      stats.mocCreated += 1;
      return wrapRelease(moc, 'moc');
    };
  }
  var origFromMoc = core.Model.fromMoc;
  if (typeof origFromMoc === 'function') {
    core.Model.fromMoc = function () {
      var model = origFromMoc.apply(this, arguments);
      stats.modelCreated += 1;
      return wrapRelease(model, 'model');
    };
  }
})(typeof window !== 'undefined' ? window : globalThis);
`

const resolveElectronExecutable = (repoRoot = DEFAULT_REPO_ROOT) => {
  const envOverride = typeof process.env.OPENPET_ELECTRON_EXECUTABLE === 'string'
    ? process.env.OPENPET_ELECTRON_EXECUTABLE.trim()
    : ''
  if (envOverride && isNonEmptyFile(envOverride)) return path.resolve(envOverride)
  const rel = process.platform === 'win32'
    ? path.join('node_modules', 'electron', 'dist', 'electron.exe')
    : process.platform === 'darwin'
      ? path.join('node_modules', 'electron', 'dist', 'Electron.app', 'Contents', 'MacOS', 'Electron')
      : path.join('node_modules', 'electron', 'dist', 'electron')
  const candidate = path.join(path.resolve(repoRoot), rel)
  if (isNonEmptyFile(candidate)) return candidate
  throw createTypedError(`Electron executable not found at ${candidate}`, 'ELECTRON_NOT_FOUND')
}

const buildElectronHarnessScript = () => `'use strict'
const fs = require('node:fs')
const path = require('node:path')
const { app, BrowserWindow, ipcMain, screen, session } = require('electron')

const configPath = process.env.OPENPET_REAL_MODELS_CONFIG
if (!configPath) throw new Error('OPENPET_REAL_MODELS_CONFIG is required')
const cfg = JSON.parse(fs.readFileSync(configPath, 'utf8'))
const { repoRoot, tempDir, models, instrumentedCorePath, smokePreloadPath, resultPath, artifactsDir } = cfg

const { configureUserDataPath } = require(path.join(repoRoot, 'apps/desktop/src/services/user-data-path'))
configureUserDataPath({ app })

const { createWindow, loadPetWindow, applyWindowScale, applyPetViewport } = require(path.join(repoRoot, 'apps/desktop/src/windows/window'))
const { clampToWorkArea, getMovementState } = require(path.join(repoRoot, 'apps/desktop/src/windows/screen'))
const { createEventBus } = require(path.join(repoRoot, 'apps/desktop/src/services/event-bus'))
const { loadSettings, saveSettings } = require(path.join(repoRoot, 'apps/desktop/src/services/settings'))
const { createSettingsService } = require(path.join(repoRoot, 'apps/desktop/src/services/settings-service'))
const { createPetPackService } = require(path.join(repoRoot, 'apps/desktop/src/services/pet-pack-service'))
const { createActionService } = require(path.join(repoRoot, 'apps/desktop/src/services/action-service'))
const { createAppLogService } = require(path.join(repoRoot, 'apps/desktop/src/services/app-log-service'))
const { createPetService } = require(path.join(repoRoot, 'apps/desktop/src/services/pet-service'))
const { createPetMovementPolicy } = require(path.join(repoRoot, 'apps/desktop/src/pet/pet-movement-policy'))
const { reloadAndSendAnimations, createPetRendererSettings } = require(path.join(repoRoot, 'apps/desktop/src/ipc'))
const { registerPetRuntimeIpc } = require(path.join(repoRoot, 'apps/desktop/src/ipc/register-pet-runtime-ipc'))
const { buildPetContextMenuItems } = require(path.join(repoRoot, 'apps/desktop/src/windows/pet-context-menu-model'))
const { constrainPetContextMenuSize, layoutPetContextMenu, measurePetContextMenu } = require(path.join(repoRoot, 'apps/desktop/src/windows/pet-context-menu-layout'))
const { IPC } = require(path.join(repoRoot, 'apps/desktop/src/shared/ipc-channels'))

const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
const assertCond = (cond, msg) => { if (!cond) throw new Error(msg) }

const CONFIGURE_ERROR_EVENTS = new Set([
  'pet.stage.configure.failed',
  'live2d.cubism.load-failed',
  'live2d.cubism.core-load-failed'
])

const recordedLogs = []
const consoleErrors = []
const pageErrors = []

const countBitmapPixels = (nativeImage) => {
  const size = nativeImage.getSize()
  const bmp = nativeImage.toBitmap()
  let alphaPixels = 0
  let coloredPixels = 0
  let minX = size.width
  let minY = size.height
  let maxX = -1
  let maxY = -1
  for (let y = 0; y < size.height; y += 1) {
    for (let x = 0; x < size.width; x += 1) {
      const i = (y * size.width + x) * 4
      if (bmp[i + 3] > 10) {
        alphaPixels += 1
        if (bmp[i] > 5 || bmp[i + 1] > 5 || bmp[i + 2] > 5) {
          coloredPixels += 1
          if (x < minX) minX = x
          if (y < minY) minY = y
          if (x > maxX) maxX = x
          if (y > maxY) maxY = y
        }
      }
    }
  }
  return {
    width: size.width,
    height: size.height,
    alphaPixels,
    coloredPixels,
    bbox: maxX >= 0 ? { minX, minY, maxX, maxY, width: maxX - minX + 1, height: maxY - minY + 1 } : null
  }
}

const capturePageWithRetry = async (win, retries = 8) => {
  for (let i = 0; i <= retries; i += 1) {
    try {
      return await win.capturePage()
    } catch (err) {
      if (i === retries || !/UnknownVizError/i.test(String(err && err.message || err))) throw err
      await sleep(200)
    }
  }
  return null
}

const run = async () => {
  const userDataDir = app.getPath('userData')
  const eventBus = createEventBus()
  const settingsService = createSettingsService({ eventBus, loadSettings, saveSettings, syncSideEffects: () => {} })
  const petPackService = createPetPackService({
    settingsService,
    userPacksDir: path.join(userDataDir, 'pet-packs'),
    projectRoot: repoRoot
  })
  const actionService = createActionService({ petPackService, settingsService, projectRoot: repoRoot })
  const appLogService = createAppLogService({ logDir: path.join(userDataDir, 'logs'), maxEntries: 5000 })
  const petMovementPolicy = createPetMovementPolicy({ screen })
  const petService = createPetService({ eventBus, settingsService, actionService, appLogService })
  const recordAppLog = (entry) => {
    const saved = appLogService.record(entry)
    recordedLogs.push(saved)
    return saved
  }
  let petWindow = null
  const getPetWindow = () => petWindow
  const sendToPetWindow = (getW, ch, data) => {
    const w = getW()
    if (w && !w.isDestroyed()) w.webContents.send(ch, data)
  }
  petService.onAction((p) => sendToPetWindow(getPetWindow, IPC.PET_PLAY_ACTION, p))
  petService.onSay((p) => sendToPetWindow(getPetWindow, IPC.PET_SAY, p))

  registerPetRuntimeIpc({
    ipcMainService: ipcMain, browserWindowService: BrowserWindow, petService, appService: app, screenService: screen,
    getPetWindow, applyPetViewport, clampToWorkArea, getMovementState, createSettingsWindow: () => null,
    petMovementPolicy, persistCanonicalSettings: null, petChatWindowService: null, petBubbleChatWindowService: null,
    buildPetContextMenuItems, constrainPetContextMenuSize, layoutPetContextMenu, measurePetContextMenu,
    showContextMenuWindow: () => {}, createPetRendererSettings, recordAppLog,
    requestAppQuit: () => app.quit(), sanitizeDetails: (d) => d, sendToPetWindow, systemCursorService: null
  })
  ipcMain.handle(IPC.PET_BUBBLE_CHAT_OPEN, () => ({ ok: false }))
  ipcMain.handle(IPC.PET_BUBBLE_CHAT_SHOW_MESSAGE, () => ({ ok: true }))
  ipcMain.on(IPC.PET_QUIT, () => {})
  ipcMain.on(IPC.SETTINGS_OPEN, () => {})

  if (smokePreloadPath) {
    if (typeof session.defaultSession.registerPreloadScript === 'function') {
      session.defaultSession.registerPreloadScript({ type: 'frame', filePath: smokePreloadPath })
    } else if (typeof session.defaultSession.setPreloads === 'function') {
      session.defaultSession.setPreloads([smokePreloadPath])
    }
  }

  // Set window scale=1.6 for crisp high-res screenshots and point live2d.cubismCorePath at temp-instrumented official Core
  const initialSettings = settingsService.get()
  settingsService.save({
    ...initialSettings,
    scale: 1.6,
    live2d: {
      ...(initialSettings.live2d || {}),
      enabled: true,
      ...(instrumentedCorePath ? { cubismCorePath: instrumentedCorePath } : {})
    }
  })

  petWindow = createWindow({ load: false })
  petWindow.webContents.on('console-message', (_e, lvl, msg) => {
    if (lvl >= 3) consoleErrors.push(String(msg || ''))
  })
  petWindow.webContents.on('render-process-gone', (_e, d) => {
    pageErrors.push('render-process-gone:' + (d && d.reason ? d.reason : 'unknown'))
  })
  petWindow.webContents.on('did-fail-load', (_e, code, desc) => {
    pageErrors.push('did-fail-load:' + code + ':' + desc)
  })
  await loadPetWindow(petWindow)
  await petWindow.webContents.executeJavaScript(\`
    window.__smokePageErrors = [];
    window.addEventListener('error', (e) => window.__smokePageErrors.push(String(e.message || e.error || 'error')));
    window.addEventListener('unhandledrejection', (e) => window.__smokePageErrors.push(String(e.reason || 'unhandledrejection')));
  \`)
  applyWindowScale(petWindow, 1.6)

  const waitForLog = async (pred, sinceIndex, timeoutMs, label) => {
    const end = Date.now() + timeoutMs
    while (Date.now() < end) {
      for (let i = sinceIndex; i < recordedLogs.length; i += 1) {
        if (pred(recordedLogs[i])) return recordedLogs[i]
      }
      await sleep(40)
    }
    const tail = recordedLogs.slice(sinceIndex).map((e) => e.event).join(', ')
    throw new Error('Timed out waiting for ' + label + ' (seen: [' + tail + '])')
  }

  await waitForLog((e) => e.event === 'pet.renderer.started', 0, 20000, 'pet.renderer.started')

  const waitFrames = async (count = 3) => {
    await petWindow.webContents.executeJavaScript(\`new Promise((resolve) => {
      let left = \${Math.max(1, count)};
      const step = () => {
        left -= 1;
        if (left <= 0) resolve(true);
        else requestAnimationFrame(step);
      };
      requestAnimationFrame(step);
    })\`)
  }

  const probeAndShot = async (artifactName, checkGlPixels = true) => {
    await waitFrames(3)
    const glProbe = await petWindow.webContents.executeJavaScript(\`(function(){
      const canvas = document.getElementById('pet-stage-canvas');
      const gl = canvas.getContext('webgl2');
      const ctrl = window.__smokeStageController;
      const insp = ctrl ? ctrl.getInspectorState() : null;
      const glError = gl ? gl.getError() : -1;
      let glColoredPixels = 0;
      if (gl && \${Boolean(checkGlPixels)}) {
        const px = new Uint8Array(canvas.width * canvas.height * 4);
        gl.finish();
        gl.readPixels(0, 0, canvas.width, canvas.height, gl.RGBA, gl.UNSIGNED_BYTE, px);
        for (let i = 0; i < px.length; i += 4) {
          if (px[i + 3] > 10 && (px[i] > 5 || px[i + 1] > 5 || px[i + 2] > 5)) glColoredPixels += 1;
        }
      }
      return {
        glType: gl ? 'webgl2' : 'none',
        glError,
        glColoredPixels,
        canvasW: canvas.width,
        canvasH: canvas.height,
        inspector: insp ? {
          rigType: insp.rigType || null,
          mode: insp.mode || null,
          rendererKind: insp.rendererKind || null,
          activeSkin: insp.currentSkin || insp.activeSkin || null,
          activeSkins: Array.isArray(insp.currentSkins) ? insp.currentSkins.slice() : [],
          skins: insp.availableSkins || insp.skins || [],
          parameterCount: Array.isArray(insp.parameters) ? insp.parameters.length : 0,
          partCount: Array.isArray(insp.parts) ? insp.parts.length : (Array.isArray(insp.partIds) ? insp.partIds.length : 0),
          expressionCount: Array.isArray(insp.expressionNames || insp.availableExpressions || insp.expressions) ? (insp.expressionNames || insp.availableExpressions || insp.expressions).length : 0,
          expressions: insp.expressionNames || insp.availableExpressions || insp.expressions || [],
          poseGroupCount: Array.isArray(insp.poseGroups) ? insp.poseGroups.length : 0,
          poseGroups: insp.poseGroups || [],
          motionGroups: insp.motionGroups || {},
          currentExpression: insp.currentExpression || '',
          overlayExpressions: Array.isArray(insp.overlayExpressions) ? insp.overlayExpressions.slice() : [],
          currentMotionIndex: insp.currentMotionIndex ?? 0,
          paused: Boolean(insp.paused),
          motionElapsedMs: insp.motionElapsedMs ?? 0,
          drawableUserDataCount: Array.isArray(insp.drawableUserData) ? insp.drawableUserData.length : 0,
          camera: insp.camera || null,
          stageTint: insp.stageTint || null,
          facing: insp.facing ?? 1,
          renderStats: insp.renderStats || null
        } : null,
        coreStats: window.__openpetRealCoreStats ? { ...window.__openpetRealCoreStats } : null,
        pageErrors: Array.isArray(window.__smokePageErrors) ? window.__smokePageErrors.slice() : []
      };
    })()\`)
    const capture = await capturePageWithRetry(petWindow)
    const bitmap = countBitmapPixels(capture)
    if (artifactsDir && artifactName) {
      fs.mkdirSync(artifactsDir, { recursive: true })
      fs.writeFileSync(path.join(artifactsDir, artifactName), capture.toPNG())
    }
    const nonEmptyPixels = Math.max(bitmap.coloredPixels, glProbe.glColoredPixels || 0)
    return { ...glProbe, bitmap, nonEmptyPixels }
  }

  const results = []
  let hasCubismModel = false

  for (const entry of models) {
    const t0 = Date.now()
    const inspected = await petPackService.inspectPackDirectory(entry.dirPath)
    assertCond(inspected.valid === true, entry.id + ' inspection failed: ' + (inspected.errors || []).join('; '))
    const imported = await petPackService.importPack(inspected.selectionId)
    assertCond(imported && imported.pack && imported.pack.id, entry.id + ' import failed')
    await petPackService.setActivePack(imported.pack.id)

    const since = recordedLogs.length
    reloadAndSendAnimations(getPetWindow, petService)
    const expectedEv = entry.kind === 'cubism' ? 'live2d.cubism.core-ready' : 'rig.stage.loaded'
    const loadedLog = await waitForLog((e) => e.event === expectedEv || e.event === 'live2d.cubism.load-failed', since, 30000, entry.id + ' ' + expectedEv)
    assertCond(loadedLog.event === expectedEv, entry.id + ' failed to load: ' + JSON.stringify(loadedLog.details || {}))
    await sleep(300)

    const primary = await probeAndShot(entry.artifactName, true)
    assertCond(primary.glType === 'webgl2', entry.id + ' expected webgl2, got ' + primary.glType)
    assertCond(primary.glError === 0, entry.id + ' expected glError === 0, got ' + primary.glError)
    assertCond(primary.nonEmptyPixels > entry.minPixels, entry.id + ' expected nonEmptyPixels > ' + entry.minPixels + ', got ' + primary.nonEmptyPixels)

    const checks = {}
    if (entry.id === 'mao') {
      hasCubismModel = true
      const expName = primary.inspector.expressions[0] || ''
      const ovExprName = primary.inspector.expressions[1] || ''
      const res = await petWindow.webContents.executeJavaScript(\`(function(){
        const c = window.__smokeStageController;
        if (\${JSON.stringify(expName)}) c.setExpression(\${JSON.stringify(expName)}, { fadeMs: 0 });
        const ovExpr = \${JSON.stringify(ovExprName)};
        const ovRes = ovExpr ? c.setOverlayExpressions([ovExpr]) : [];
        c.setLookAt(0.6, -0.35);
        ['a','i','u','e','o'].forEach((v) => c.setLipSync(0.85, 600, v));
        c.setAction('TapBody', { motionGroup: 'TapBody', motionIndex: 0 });
        c.setStageTint({ opacity: 0.85, multiplyColor: [0.95, 0.92, 1], screenColor: [0.02, 0.02, 0.06] });
        c.setCamera({ autoFrame: 'portrait' });
        const hit = c.triggerHitArea('Head', { notify: false });
        c.resetCamera();
        c.resetStageTint();
        return { hit: Boolean(hit && hit.hit), expr: c.getInspectorState().currentExpression, overlayExpressions: ovRes };
      })()\`)
      await sleep(150)
      const after = await probeAndShot('', true)
      assertCond(after.glError === 0 && after.nonEmptyPixels > entry.minPixels, 'mao interactive check glError/pixels failed')
      assertCond(!expName || (res.expr && res.expr !== 'normal'), 'mao expected real expression switch to ' + expName + ', got ' + res.expr)
      assertCond(primary.inspector.renderStats && primary.inspector.renderStats.drawableCount > 0 && primary.inspector.renderStats.maskFboSkips >= 1, 'mao expected renderStats.maskFboSkips >= 1, got ' + JSON.stringify(primary.inspector.renderStats))
      await petWindow.webContents.executeJavaScript('window.__smokeStageController.setOverlayExpressions([]);')
      checks.mao = { ...res, afterGlError: after.glError, renderStats: primary.inspector.renderStats }
    } else if (entry.id === 'haru') {
      hasCubismModel = true
      const texCount = Number(loadedLog.details && loadedLog.details.textureCount || 0)
      assertCond(texCount >= 2, 'haru expected textureCount >= 2, got ' + texCount)
      const res = await petWindow.webContents.executeJavaScript(\`(function(){
        const c = window.__smokeStageController;
        const insp = c.getInspectorState();
        let poseSwitched = false;
        if (insp.poseGroups && insp.poseGroups.length > 0 && insp.poseGroups[0].parts && insp.poseGroups[0].parts.length >= 2) {
          poseSwitched = c.setPosePart(insp.poseGroups[0].parts[1].id, insp.poseGroups[0].id);
        }
        const exps = insp.expressionNames || insp.availableExpressions || insp.expressions || [];
        if (exps[0]) c.setExpression(exps[0], { fadeMs: 0 });
        c.setAction('TapBody', { motionGroup: 'TapBody', motionIndex: 0 });
        return { poseSwitched, expr: c.getInspectorState().currentExpression, userdataCount: (insp.drawableUserData || []).length };
      })()\`)
      await sleep(150)
      const after = await probeAndShot('', true)
      assertCond(after.glError === 0 && after.nonEmptyPixels > entry.minPixels, 'haru interactive check failed')
      assertCond(res.userdataCount >= 3, 'haru expected userdataCount >= 3, got ' + res.userdataCount)
      checks.haru = { textureCount: texCount, ...res, afterGlError: after.glError }
    } else if (entry.id === 'hiyori') {
      hasCubismModel = true
      const res = await petWindow.webContents.executeJavaScript(\`(function(){
        const c = window.__smokeStageController;
        c.setFacing(-1, { immediate: true });
        c.setPaused(true);
        c.seekMotion(350);
        const insp = c.getInspectorState();
        return { facing: insp.facing, paused: insp.paused, elapsed: insp.motionElapsedMs };
      })()\`)
      const after = await probeAndShot('', true)
      assertCond(after.glError === 0 && after.nonEmptyPixels > entry.minPixels, 'hiyori left-facing pause/seek failed')
      await petWindow.webContents.executeJavaScript('window.__smokeStageController.setPaused(false); window.__smokeStageController.setFacing(1, { immediate: true });')
      checks.hiyori = { ...res, leftPixels: after.nonEmptyPixels, afterGlError: after.glError }
    } else if (entry.id === 'spineboy-pro') {
      const ir = inspected.pack && inspected.pack.rigSummary && inspected.pack.rigSummary.interopReport
      assertCond(ir && ir.importedIk >= 7, 'spineboy-pro expected importedIk >= 7, got ' + (ir && ir.importedIk))
      assertCond(ir && ir.importedOneBoneIk >= 5, 'spineboy-pro expected importedOneBoneIk >= 5, got ' + (ir && ir.importedOneBoneIk))
      assertCond(ir && ir.importedSlotAttachments >= 10, 'spineboy-pro expected importedSlotAttachments >= 10, got ' + (ir && ir.importedSlotAttachments))
      assertCond(ir && ir.deformTimelinesCount >= 1, 'spineboy-pro expected Spine 4.2 attachments deformTimelinesCount >= 1, got ' + (ir && ir.deformTimelinesCount))
      assertCond(ir && ir.importedTransformTimelines >= 1, 'spineboy-pro expected importedTransformTimelines >= 1, got ' + (ir && ir.importedTransformTimelines))
      const hRatio = primary.bitmap.bbox ? primary.bitmap.bbox.height / Math.max(1, primary.canvasH) : 0
      assertCond(hRatio > 0.35, 'spineboy-pro expected full-body height ratio > 0.35 in idle, got ' + hRatio.toFixed(3))
      await petWindow.webContents.executeJavaScript("window.__smokeStageController.setAction('aim');")
      await sleep(180)
      const aimSample = await probeAndShot('', true)
      assertCond(aimSample.glError === 0 && aimSample.nonEmptyPixels > entry.minPixels, 'spineboy-pro aim failed')
      await petWindow.webContents.executeJavaScript("window.__smokeStageController.setAction('hoverboard');")
      await sleep(180)
      const hoverSample = await probeAndShot('', true)
      assertCond(hoverSample.glError === 0 && hoverSample.nonEmptyPixels > entry.minPixels, 'spineboy-pro hoverboard failed')
      await petWindow.webContents.executeJavaScript("window.__smokeStageController.setAction('portal');")
      await sleep(180)
      const portalSample = await probeAndShot('', true)
      assertCond(portalSample.glError === 0, 'spineboy-pro portal glError !== 0')
      await petWindow.webContents.executeJavaScript("window.__smokeStageController.setAction('walk');")
      await sleep(180)
      const walkSample = await probeAndShot('04b-spineboy-walk.png', true)
      assertCond(walkSample.glError === 0 && walkSample.nonEmptyPixels > entry.minPixels, 'spineboy-pro walk failed')
      const hitCenter = await petWindow.webContents.executeJavaScript(\`(function(){
        const canvas = document.getElementById('pet-stage-canvas');
        const r = canvas.getBoundingClientRect();
        return window.__smokeStageController.hitTest(r.left + r.width * 0.5, r.top + r.height * 0.55, { notify: false });
      })()\`)
      checks.spineboy = { idleHeightRatio: Number(hRatio.toFixed(3)), aimPixels: aimSample.nonEmptyPixels, hoverPixels: hoverSample.nonEmptyPixels, portalGlError: portalSample.glError, walkPixels: walkSample.nonEmptyPixels, importedIk: ir.importedIk, importedOneBoneIk: ir.importedOneBoneIk, slotAttachments: ir.importedSlotAttachments, deformTimelines: ir.deformTimelinesCount, transformTimelines: ir.importedTransformTimelines, hitCenter }
    } else if (entry.id === 'mix-and-match-pro') {
      const ir = inspected.pack && inspected.pack.rigSummary && inspected.pack.rigSummary.interopReport
      assertCond(ir && ir.importedWeightedPaths >= 4, 'mix-and-match-pro expected importedWeightedPaths >= 4, got ' + (ir && ir.importedWeightedPaths))
      assertCond(primary.inspector.activeSkin === 'full-skins/boy', 'mix-and-match-pro expected auto-selected full-skins/boy, got ' + primary.inspector.activeSkin)
      await petWindow.webContents.executeJavaScript("window.__smokeStageController.setAction('walk');")
      await sleep(180)
      const walkSample = await probeAndShot('', true)
      assertCond(walkSample.glError === 0 && walkSample.nonEmptyPixels > entry.minPixels, 'mix-and-match-pro walk failed')
      await petWindow.webContents.executeJavaScript("window.__smokeStageController.setSkin('full-skins/girl');")
      await sleep(180)
      const girlSample = await probeAndShot('05b-mix-and-match-girl.png', true)
      assertCond(girlSample.glError === 0 && girlSample.nonEmptyPixels > entry.minPixels, 'mix-and-match-pro girl skin failed')
      assertCond(girlSample.inspector.activeSkin === 'full-skins/girl', 'expected activeSkin=full-skins/girl')
      await petWindow.webContents.executeJavaScript("window.__smokeStageController.setSkin('full-skins/girl-blue-cape');")
      await sleep(180)
      const capeSample = await probeAndShot('', true)
      assertCond(capeSample.glError === 0 && capeSample.nonEmptyPixels > entry.minPixels, 'mix-and-match-pro girl-blue-cape failed')
      await petWindow.webContents.executeJavaScript("window.__smokeStageController.setSkins(['skin-base', 'eyes/violet', 'hair/pink', 'clothes/dress-green', 'accessories/backpack']);")
      await sleep(180)
      const customSample = await probeAndShot('05c-mix-and-match-custom.png', true)
      assertCond(customSample.glError === 0 && customSample.nonEmptyPixels > entry.minPixels, 'mix-and-match-pro custom 5-skin combo failed')
      assertCond(customSample.inspector.activeSkins.length === 5, 'mix-and-match-pro expected 5 activeSkins, got ' + JSON.stringify(customSample.inspector.activeSkins))
      checks.mixAndMatch = {
        initialSkin: primary.inspector.activeSkin,
        weightedPaths: ir.importedWeightedPaths,
        walkPixels: walkSample.nonEmptyPixels,
        girlPixels: girlSample.nonEmptyPixels,
        capePixels: capeSample.nonEmptyPixels,
        customPixels: customSample.nonEmptyPixels,
        customSkins: customSample.inspector.activeSkins,
        skinCount: primary.inspector.skins.length
      }
    } else if (entry.id === 'celestial-circus-pro') {
      const ir = inspected.pack && inspected.pack.rigSummary && inspected.pack.rigSummary.interopReport
      assertCond(ir && ir.importedPhysicsTimelines >= 10, 'celestial-circus-pro expected importedPhysicsTimelines >= 10, got ' + (ir && ir.importedPhysicsTimelines))
      assertCond(ir && ir.importedSlotAttachments >= 6, 'celestial-circus-pro expected importedSlotAttachments >= 6, got ' + (ir && ir.importedSlotAttachments))
      const hRatio = primary.bitmap.bbox ? primary.bitmap.bbox.height / Math.max(1, primary.canvasH) : 0
      assertCond(hRatio > 0.40, 'celestial-circus-pro expected full framing height ratio > 0.40, got ' + hRatio.toFixed(3))
      await petWindow.webContents.executeJavaScript(\`(function(){
        const c = window.__smokeStageController;
        const mg = Object.keys(c.getInspectorState().motionGroups || {});
        if (mg.includes('wind-idle')) c.setAction('wind-idle');
        else if (mg.includes('swing')) c.setAction('swing');
        else if (mg[1]) c.setAction(mg[1]);
        c.setStageTint({ opacity: 0.9, multiplyColor: [0.92, 0.9, 1], screenColor: [0.02, 0.02, 0.05] });
      })()\`)
      await sleep(220)
      const swingSample = await probeAndShot('', true)
      assertCond(swingSample.glError === 0 && swingSample.nonEmptyPixels > entry.minPixels, 'celestial-circus-pro wind-idle/swing failed')
      await petWindow.webContents.executeJavaScript('window.__smokeStageController.resetStageTint();')
      checks.celestialCircus = { heightRatio: Number(hRatio.toFixed(3)), swingPixels: swingSample.nonEmptyPixels, physicsCount: ir.importedPhysicsConstraints ?? null, physicsTimelines: ir.importedPhysicsTimelines ?? 0, slotAttachments: ir.importedSlotAttachments }
    } else if (entry.id === 'live2d-open-complex-vtuber') {
      assertCond(primary.inspector.partCount >= 24, 'live2d-open-complex-vtuber expected >= 24 parts, got ' + primary.inspector.partCount)
      await petWindow.webContents.executeJavaScript(\`(function(){
        const c = window.__smokeStageController;
        c.setPosePart('arm_r_wand', 'arm-pose');
        c.setPosePart('headgear_glasses', 'headgear');
        c.setSkin('midnight-idol');
        c.setExpression('happy', { fadeMs: 0 });
        c.setOverlayExpressions(['shy']);
        c.setLookAt(0.75, -0.35);
        c.setOverlayAction('nod', { weight: 0.8 });
      })()\`)
      await sleep(180)
      const midnightSample = await probeAndShot('07b-open-complex-midnight.png', true)
      assertCond(midnightSample.glError === 0 && midnightSample.nonEmptyPixels > entry.minPixels, 'open-complex midnight skin check failed')
      assertCond(Array.isArray(midnightSample.inspector.overlayExpressions) && midnightSample.inspector.overlayExpressions.includes('shy'), 'open-complex expected overlayExpressions to include shy')
      await petWindow.webContents.executeJavaScript("window.__smokeStageController.setOverlayExpressions([]); window.__smokeStageController.setSkin('sakura-spring'); window.__smokeStageController.clearOverlayAction('nod');")
      await sleep(150)
      const sakuraSample = await probeAndShot('', true)
      assertCond(sakuraSample.glError === 0 && sakuraSample.nonEmptyPixels > entry.minPixels, 'open-complex sakura skin check failed')
      checks.openComplex = {
        parts: primary.inspector.partCount,
        midnightPixels: midnightSample.nonEmptyPixels,
        sakuraPixels: sakuraSample.nonEmptyPixels
      }
    } else if (entry.id === 'community-spine-42-complex') {
      const ir = inspected.pack && inspected.pack.rigSummary && inspected.pack.rigSummary.interopReport
      assertCond(ir && ir.importedIk >= 2, 'community-spine-42-complex expected importedIk >= 2')
      assertCond(ir && ir.importedOneBoneIk >= 1, 'community-spine-42-complex expected importedOneBoneIk >= 1')
      assertCond(ir && ir.importedPathConstraints >= 1, 'community-spine-42-complex expected pathConstraints >= 1')
      assertCond(ir && ir.importedWeightedPaths >= 1, 'community-spine-42-complex expected importedWeightedPaths >= 1')
      assertCond(ir && ir.importedSlotAttachments >= 1, 'community-spine-42-complex expected importedSlotAttachments >= 1, got ' + (ir && ir.importedSlotAttachments))
      assertCond(ir && ir.importedPhysicsConstraints >= 2, 'community-spine-42-complex expected physicsConstraints >= 2')
      assertCond(ir && ir.importedBoundingBoxes >= 2, 'community-spine-42-complex expected boundingBoxes >= 2')
      assertCond(ir && ir.importedClippingMasks >= 2, 'community-spine-42-complex expected clippingMasks >= 2')
      assertCond(ir && ir.importedTransformTimelines >= 1, 'community-spine-42-complex expected importedTransformTimelines >= 1')
      assertCond(ir && ir.importedPathTimelines >= 1, 'community-spine-42-complex expected importedPathTimelines >= 1')
      assertCond(ir && ir.importedPhysicsTimelines >= 1, 'community-spine-42-complex expected importedPhysicsTimelines >= 1')
      assertCond(ir && ir.deformTimelinesCount >= 1, 'community-spine-42-complex expected deformTimelinesCount >= 1')
      await petWindow.webContents.executeJavaScript("window.__smokeStageController.setSkin('crimson'); window.__smokeStageController.setAction('portal');")
      await sleep(180)
      const crimsonSample = await probeAndShot('', true)
      assertCond(crimsonSample.glError === 0 && crimsonSample.nonEmptyPixels > entry.minPixels, 'community-spine-42-complex crimson/portal failed')
      await petWindow.webContents.executeJavaScript("window.__smokeStageController.setSkin('starlight'); window.__smokeStageController.setAction('casting');")
      await sleep(180)
      const starlightSample = await probeAndShot('', true)
      assertCond(starlightSample.glError === 0 && starlightSample.nonEmptyPixels > entry.minPixels, 'community-spine-42-complex starlight/casting failed')
      await petWindow.webContents.executeJavaScript("window.__smokeStageController.setSkins(['default', 'starlight', 'acc/star-brooch']); window.__smokeStageController.setAction('casting');")
      await sleep(180)
      const comboSample = await probeAndShot('', true)
      assertCond(comboSample.glError === 0 && comboSample.nonEmptyPixels > entry.minPixels, 'community-spine-42-complex combo skins/casting failed')
      assertCond(comboSample.inspector.activeSkins.length === 3, 'community-spine-42-complex expected 3 activeSkins, got ' + JSON.stringify(comboSample.inspector.activeSkins))
      assertCond(ir.warnings.length === 0, 'community-spine-42-complex expected 0 warnings, got ' + JSON.stringify(ir.warnings))
      checks.spineComplex = {
        crimsonPixels: crimsonSample.nonEmptyPixels,
        starlightPixels: starlightSample.nonEmptyPixels,
        comboPixels: comboSample.nonEmptyPixels,
        comboSkins: comboSample.inspector.activeSkins,
        ikTimelines: ir.importedIkTimelines ?? 0,
        transformTimelines: ir.importedTransformTimelines ?? 0,
        pathTimelines: ir.importedPathTimelines ?? 0,
        physicsTimelines: ir.importedPhysicsTimelines ?? 0,
        deformTimelines: ir.deformTimelinesCount ?? 0,
        warnings: ir.warnings.length
      }
    }

    results.push({
      id: entry.id,
      label: entry.label,
      kind: entry.kind,
      loadMs: Date.now() - t0,
      drawableCount: loadedLog.details?.drawableCount ?? primary.inspector?.partCount ?? 0,
      textureCount: loadedLog.details?.textureCount ?? null,
      glType: primary.glType,
      glError: primary.glError,
      nonEmptyPixels: primary.nonEmptyPixels,
      bbox: primary.bitmap.bbox,
      canvasSize: [primary.canvasW, primary.canvasH],
      artifactName: entry.artifactName,
      checks,
      ok: true
    })
  }

  // Round-trip back to legacy-cat to force final Cubism WASM release
  const rtIndex = recordedLogs.length
  await petPackService.setActivePack('legacy-cat')
  reloadAndSendAnimations(getPetWindow, petService)
  await waitForLog(
    (e) => e.event === 'pet.action.changed' && (!e.details || !e.details.renderMode || e.details.renderMode === 'sprite-atlas'),
    rtIndex,
    15000,
    'round-trip legacy-cat'
  )
  await sleep(120)

  const finalCheck = await petWindow.webContents.executeJavaScript(\`({
    coreStats: window.__openpetRealCoreStats ? { ...window.__openpetRealCoreStats } : null,
    pageErrors: Array.isArray(window.__smokePageErrors) ? window.__smokePageErrors.slice() : []
  })\`)
  const coreStats = finalCheck.coreStats || { mocCreated: 0, mocReleased: 0, modelCreated: 0, modelReleased: 0 }
  if (hasCubismModel) {
    assertCond(coreStats.mocCreated >= 1, 'Expected real Cubism Core mocCreated >= 1')
    assertCond(coreStats.mocReleased === coreStats.mocCreated, 'Expected mocReleased === mocCreated (' + coreStats.mocReleased + '/' + coreStats.mocCreated + ')')
    assertCond(coreStats.modelReleased === coreStats.modelCreated, 'Expected modelReleased === modelCreated (' + coreStats.modelReleased + '/' + coreStats.modelCreated + ')')
  }

  const configureErrors = recordedLogs
    .filter((entry) => CONFIGURE_ERROR_EVENTS.has(entry.event))
    .map((entry) => ({ event: entry.event, details: entry.details || {} }))
  const combinedPageErrors = [...pageErrors, ...(finalCheck.pageErrors || [])]
  assertCond(consoleErrors.length === 0, 'Console errors: ' + consoleErrors.join(' | '))
  assertCond(combinedPageErrors.length === 0, 'Page errors: ' + combinedPageErrors.join(' | '))
  assertCond(configureErrors.length === 0, 'Configure errors: ' + JSON.stringify(configureErrors))

  return {
    ok: true,
    electronVersion: process.versions.electron || '',
    models: results,
    cubismLifecycle: coreStats,
    consoleErrors,
    pageErrors: combinedPageErrors,
    configureErrors
  }
}

app.whenReady()
  .then(run)
  .then((report) => {
    fs.mkdirSync(path.dirname(resultPath), { recursive: true })
    fs.writeFileSync(resultPath, JSON.stringify(report, null, 2) + '\\n', 'utf8')
    app.quit()
  })
  .catch((err) => {
    fs.mkdirSync(path.dirname(resultPath), { recursive: true })
    fs.writeFileSync(resultPath, JSON.stringify({
      ok: false,
      error: err && err.message ? err.message : String(err),
      stack: err && err.stack ? err.stack : '',
      consoleErrors: consoleErrors.slice(-20),
      pageErrors: pageErrors.slice(-20),
      lastLogs: recordedLogs.slice(-15).map((e) => ({ event: e.event, level: e.level, message: e.message || '', details: e.details || {} }))
    }, null, 2) + '\\n', 'utf8')
    app.exit(1)
  })
`

const buildSpawnArgs = ({ harnessPath, userDataDir, noSandbox = false, swiftshader = false }) => {
  const args = [harnessPath, `--user-data-dir=${userDataDir}`]
  if (noSandbox) args.push('--no-sandbox')
  if (swiftshader) {
    args.push('--enable-unsafe-swiftshader', '--ignore-gpu-blocklist')
  }
  return args
}

async function runRealModelsSmoke({
  repoRoot = DEFAULT_REPO_ROOT,
  artifactsDir = '',
  cacheDir = '',
  models = [],
  timeoutMs = DEFAULT_TIMEOUT_MS,
  noSandbox = false,
  swiftshader = false,
  fetchImpl = globalThis.fetch
} = {}) {
  const resolvedRoot = path.resolve(repoRoot || DEFAULT_REPO_ROOT)
  const selected = selectModels(models)
  const executablePath = resolveElectronExecutable(resolvedRoot)
  const resolvedArtifacts = artifactsDir ? path.resolve(artifactsDir) : ''
  if (resolvedArtifacts) fs.mkdirSync(resolvedArtifacts, { recursive: true })

  const { corePath, cacheDir: resolvedCache } = await ensureRealModelAssets(selected, cacheDir, { fetchImpl })

  const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'openpet-real-models-e2e-'))
  try {
    let instrumentedCorePath = ''
    if (selected.some((m) => m.kind === 'cubism')) {
      const rawCore = fs.readFileSync(corePath, 'utf8')
      instrumentedCorePath = path.join(tempDir, 'live2dcubismcore.min.js')
      fs.writeFileSync(instrumentedCorePath, buildInstrumentedCubismCore(rawCore), 'utf8')
    }

    const smokePreloadPath = path.join(tempDir, 'smoke-stage-hook-preload.js')
    fs.writeFileSync(smokePreloadPath, [
      "const { webFrame } = require('electron')",
      'webFrame.executeJavaScript(`',
      '  (function () {',
      '    var _stageNs;',
      "    Object.defineProperty(window, 'OpenPetPetStage', {",
      '      configurable: true,',
      '      enumerable: true,',
      '      get: function () { return _stageNs; },',
      '      set: function (val) {',
      "        if (val && typeof val.createPetStageController === 'function') {",
      '          var origCreate = val.createPetStageController;',
      '          _stageNs = Object.assign({}, val, {',
      '            createPetStageController: function () {',
      '              var ctrl = origCreate.apply(this, arguments);',
      '              window.__smokeStageController = ctrl;',
      '              return ctrl;',
      '            }',
      '          });',
      '        } else {',
      '          _stageNs = val;',
      '        }',
      '      }',
      '    });',
      '  })();',
      '`)'
    ].join('\n') + '\n', 'utf8')

    const resolvedModels = selected.map((entry) => ({
      ...entry,
      dirPath: entry.source === 'fixture'
        ? path.join(resolvedRoot, 'tests', 'fixtures', 'rig-packs', entry.fixtureFolder)
        : path.join(resolvedCache, entry.cacheFolder)
    }))

    const harnessPath = path.join(tempDir, 'real-models-harness.js')
    const configPath = path.join(tempDir, 'real-models-config.json')
    const resultPath = path.join(tempDir, 'real-models-result.json')
    fs.writeFileSync(harnessPath, buildElectronHarnessScript(), 'utf8')
    fs.writeFileSync(configPath, JSON.stringify({
      repoRoot: resolvedRoot,
      tempDir,
      models: resolvedModels,
      instrumentedCorePath,
      smokePreloadPath,
      resultPath,
      artifactsDir: resolvedArtifacts
    }, null, 2), 'utf8')

    const childEnv = { ...process.env }
    delete childEnv.ELECTRON_RUN_AS_NODE
    childEnv.OPENPET_USER_DATA_DIR = tempDir
    childEnv.OPENPET_REAL_MODELS_CONFIG = configPath

    const useNoSandbox = Boolean(noSandbox || process.env.OPENPET_ELECTRON_SMOKE_NO_SANDBOX === '1')
    const useSwiftShader = Boolean(swiftshader || (process.platform === 'linux' && process.env.CI === 'true'))
    const spawnArgs = buildSpawnArgs({
      harnessPath,
      userDataDir: tempDir,
      noSandbox: useNoSandbox,
      swiftshader: useSwiftShader
    })

    const childResult = await new Promise((resolve, reject) => {
      const stdoutChunks = []
      const stderrChunks = []
      let stdoutLen = 0
      let stderrLen = 0
      let timedOut = false
      let killTimer = null
      const child = spawn(executablePath, spawnArgs, {
        cwd: resolvedRoot,
        env: childEnv,
        windowsHide: true,
        stdio: ['ignore', 'pipe', 'pipe']
      })
      child.stdout?.on('data', (c) => {
        if (stdoutLen < MAX_CAPTURE_CHARS) {
          const s = c.toString('utf8').slice(0, MAX_CAPTURE_CHARS - stdoutLen)
          stdoutChunks.push(s)
          stdoutLen += s.length
        }
      })
      child.stderr?.on('data', (c) => {
        if (stderrLen < MAX_CAPTURE_CHARS) {
          const s = c.toString('utf8').slice(0, MAX_CAPTURE_CHARS - stderrLen)
          stderrChunks.push(s)
          stderrLen += s.length
        }
      })
      const timer = setTimeout(() => {
        timedOut = true
        try { child.kill('SIGTERM') } catch {}
        killTimer = setTimeout(() => { try { child.kill('SIGKILL') } catch {} }, 2000)
        killTimer.unref?.()
      }, Math.round(timeoutMs))
      timer.unref?.()
      child.once('error', (err) => {
        clearTimeout(timer)
        if (killTimer) clearTimeout(killTimer)
        reject(createTypedError(`Failed to spawn Electron: ${err.message || err}`, 'ELECTRON_SPAWN_FAILED'))
      })
      child.once('close', (code, signal) => {
        clearTimeout(timer)
        if (killTimer) clearTimeout(killTimer)
        resolve({ code, signal, timedOut, stdout: stdoutChunks.join(''), stderr: stderrChunks.join('') })
      })
    })

    if (childResult.timedOut) {
      throw createTypedError(`Real models smoke timed out after ${timeoutMs}ms`, 'ELECTRON_SMOKE_TIMEOUT')
    }
    const report = fs.existsSync(resultPath) ? JSON.parse(fs.readFileSync(resultPath, 'utf8')) : null
    if (childResult.code !== 0 || !report || report.ok !== true) {
      const detail = report?.error || childResult.stderr.slice(-800) || childResult.stdout.slice(-800) || `exit ${childResult.code}`
      throw createTypedError(`Real models Electron E2E failed: ${detail}`, 'ELECTRON_SMOKE_FAILED')
    }
    return report
  } finally {
    fs.rmSync(tempDir, { recursive: true, force: true, maxRetries: 8, retryDelay: 60 })
  }
}

const formatSummaryLine = (report) => {
  const parts = (report.models || []).map((m) => `${m.id}=${m.nonEmptyPixels}px(${m.loadMs}ms)`)
  const lc = report.cubismLifecycle || {}
  return `[smoke-electron-live2d-real-models] PASS: electron=${report.electronVersion} released=${lc.mocReleased}/${lc.mocCreated} models=[${parts.join(', ')}]`
}

if (require.main === module) {
  Promise.resolve()
    .then(async () => {
      const options = parseArgs(process.argv.slice(2))
      if (options.help) {
        console.log(usage())
        return
      }
      const report = await runRealModelsSmoke({
        repoRoot: DEFAULT_REPO_ROOT,
        artifactsDir: options.artifactsDir,
        cacheDir: options.cacheDir,
        models: options.models,
        timeoutMs: options.timeoutMs,
        noSandbox: options.noSandbox,
        swiftshader: options.swiftshader
      })
      if (options.json) console.log(JSON.stringify(report, null, 2))
      else console.log(formatSummaryLine(report))
    })
    .catch((err) => {
      console.error(err?.stack || err?.message || String(err))
      process.exit(1)
    })
}

module.exports = {
  CUBISM_CORE_URL,
  REAL_MODEL_CATALOG,
  parseArgs,
  resolveCacheDir,
  selectModels,
  collectCubismFileRefs,
  buildDownloadPlan,
  buildSpawnArgs,
  buildInstrumentedCubismCore,
  ensureRealModelAssets,
  runRealModelsSmoke,
  formatSummaryLine
}
