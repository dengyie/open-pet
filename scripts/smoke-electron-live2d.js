#!/usr/bin/env node
'use strict'

const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')
const { spawn } = require('node:child_process')

const DEFAULT_REPO_ROOT = path.resolve(__dirname, '..')
const DEFAULT_TIMEOUT_MS = 90000
const MAX_CAPTURE_CHARS = 64 * 1024

const createTypedError = (message, code, name = 'Error') => Object.assign(new Error(message), {
  code,
  name
})

const usage = () => [
  'Usage: node scripts/smoke-electron-live2d.js [options]',
  '',
  'Runs a real Electron Live2D / Skeleton-Spine / BYO Cubism WebGL2 stage E2E smoke test',
  'in an isolated temporary userData profile.',
  '',
  'Options:',
  '  --json                   Print a single structured JSON report to stdout',
  '  --artifacts-dir <dir>    Save capturePage() PNG screenshots for each transition',
  `  --timeout-ms <ms>        Override child Electron timeout in ms (default: ${DEFAULT_TIMEOUT_MS})`,
  '  --help, -h               Show this help message and exit 0'
].join('\n')

const readFlagValue = (argv, index, flag) => {
  const value = argv[index + 1]
  if (!value || value.startsWith('--')) {
    throw createTypedError(`${flag} requires a value`, 'INVALID_ARGS', 'SmokeArgsError')
  }
  return value
}

/**
 * Parse CLI arguments for the Electron Live2D smoke runner.
 * @param {string[]} [argv]
 * @returns {{ json: boolean, artifactsDir: string, timeoutMs: number, help: boolean }}
 */
const parseArgs = (argv = process.argv.slice(2)) => {
  if (!Array.isArray(argv)) {
    throw createTypedError('Arguments must be an array', 'INVALID_ARGS', 'SmokeArgsError')
  }
  const options = {
    json: false,
    artifactsDir: '',
    timeoutMs: DEFAULT_TIMEOUT_MS,
    help: false
  }

  for (let i = 0; i < argv.length; i += 1) {
    const arg = String(argv[i] ?? '')
    if (arg === '--json') {
      options.json = true
    } else if (arg === '--help' || arg === '-h') {
      options.help = true
    } else if (arg === '--artifacts-dir') {
      options.artifactsDir = readFlagValue(argv, i, arg)
      i += 1
    } else if (arg.startsWith('--artifacts-dir=')) {
      const value = arg.slice('--artifacts-dir='.length)
      if (!value) throw createTypedError('--artifacts-dir requires a value', 'INVALID_ARGS', 'SmokeArgsError')
      options.artifactsDir = value
    } else if (arg === '--timeout-ms') {
      const raw = readFlagValue(argv, i, arg)
      options.timeoutMs = Number(raw)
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
  return options
}

const isExistingFile = (filePath) => {
  try {
    return Boolean(filePath && fs.existsSync(filePath) && fs.statSync(filePath).isFile())
  } catch {
    return false
  }
}

const getElectronDistRelativePaths = (platform = process.platform) => {
  if (platform === 'win32') return [path.join('node_modules', 'electron', 'dist', 'electron.exe')]
  if (platform === 'darwin') return [path.join('node_modules', 'electron', 'dist', 'Electron.app', 'Contents', 'MacOS', 'Electron')]
  return [path.join('node_modules', 'electron', 'dist', 'electron')]
}

const defaultResolveElectronModule = (repoRoot) => {
  try {
    const resolvedModule = require.resolve('electron', { paths: [repoRoot] })
    return require(resolvedModule)
  } catch {
    return null
  }
}

/**
 * Resolve the Electron desktop binary path for the target repository root.
 * @param {string} [repoRoot]
 * @param {{ env?: NodeJS.ProcessEnv, platform?: string, resolveElectronModule?: (root: string) => unknown }} [options]
 * @returns {string}
 */
const resolveElectronExecutable = (
  repoRoot = DEFAULT_REPO_ROOT,
  {
    env = process.env,
    platform = process.platform,
    resolveElectronModule = defaultResolveElectronModule
  } = {}
) => {
  const resolvedRoot = path.resolve(repoRoot || DEFAULT_REPO_ROOT)
  const envOverride = typeof env?.OPENPET_ELECTRON_EXECUTABLE === 'string'
    ? env.OPENPET_ELECTRON_EXECUTABLE.trim()
    : ''

  if (envOverride) {
    const resolvedOverride = path.resolve(envOverride)
    if (!isExistingFile(resolvedOverride)) {
      throw createTypedError(
        `OPENPET_ELECTRON_EXECUTABLE does not exist or is not a file: ${resolvedOverride}`,
        'ELECTRON_NOT_FOUND',
        'ElectronExecutableNotFoundError'
      )
    }
    return resolvedOverride
  }

  for (const relPath of getElectronDistRelativePaths(platform)) {
    const candidate = path.join(resolvedRoot, relPath)
    if (isExistingFile(candidate)) return candidate
  }

  const electronModuleExport = resolveElectronModule(resolvedRoot)
  if (typeof electronModuleExport === 'string' && electronModuleExport.trim()) {
    const resolvedExport = path.resolve(electronModuleExport.trim())
    if (isExistingFile(resolvedExport)) return resolvedExport
  }

  throw createTypedError(
    `Electron executable not found under ${resolvedRoot}. Install electron or set OPENPET_ELECTRON_EXECUTABLE.`,
    'ELECTRON_NOT_FOUND',
    'ElectronExecutableNotFoundError'
  )
}

/**
 * Build a deterministic mock Live2DCubismCore browser script for BYO Core E2E verification.
 * @returns {string}
 */
const buildMockCubismCoreScript = () => `
(function (root) {
  var stats = root.__cubismStubStats = {
    mocCreated: 0,
    mocReleased: 0,
    modelCreated: 0,
    modelReleased: 0,
    updates: 0
  };
  var paramIds = [
    'ParamAngleX',
    'ParamAngleY',
    'ParamAngleZ',
    'ParamEyeLOpen',
    'ParamEyeROpen',
    'ParamEyeBallX',
    'ParamEyeBallY',
    'ParamMouthOpenY',
    'ParamMouthForm',
    'ParamBreath',
    'ParamHairFront'
  ];

  root.Live2DCubismCore = {
    Version: { csmGetVersion: function () { return 5; } },
    Moc: {
      fromArrayBuffer: function (buf) {
        if (!buf || buf.byteLength < 4) throw new Error('Invalid moc3 buffer');
        stats.mocCreated += 1;
        return {
          release: function () { stats.mocReleased += 1; }
        };
      }
    },
    Model: {
      fromMoc: function (_moc) {
        stats.modelCreated += 1;
        var defaults = new Float32Array(paramIds.length);
        defaults[3] = 1;
        defaults[4] = 1;
        var values = new Float32Array(defaults);
        var minVals = new Float32Array(paramIds.map(function (id) {
          return (id.indexOf('Eye') >= 0 && id.indexOf('Open') >= 0) || id === 'ParamMouthOpenY' || id === 'ParamBreath' ? 0 : -30;
        }));
        var maxVals = new Float32Array(paramIds.map(function (id) {
          return (id.indexOf('Eye') >= 0 && id.indexOf('Open') >= 0) || id === 'ParamMouthOpenY' || id === 'ParamBreath' ? 1 : 30;
        }));

        var baseBody = [-0.55, -0.05, 0.55, -0.05, 0.55, -0.88, -0.55, -0.88];
        var baseHead = [-0.48, 0.85, 0.48, 0.85, 0.48, 0.02, -0.48, 0.02];
        var basePupil = [-0.18, 0.54, 0.18, 0.54, 0.18, 0.28, -0.18, 0.28];

        var bodyVerts = new Float32Array(baseBody);
        var headVerts = new Float32Array(baseHead);
        var pupilVerts = new Float32Array(basePupil);

        function shiftQuad(dst, src, dx, dy) {
          for (var i = 0; i < src.length; i += 2) {
            dst[i] = src[i] + dx;
            dst[i + 1] = src[i + 1] + dy;
          }
        }

        return {
          canvasinfo: {
            CanvasWidth: 256,
            CanvasHeight: 256,
            CentralPosX: 128,
            CentralPosY: 128,
            PixelsPerUnit: 128
          },
          parameters: {
            count: paramIds.length,
            ids: paramIds,
            values: values,
            defaultValues: defaults,
            minimumValues: minVals,
            maximumValues: maxVals
          },
          parts: {
            count: 2,
            ids: ['PartHead', 'PartBody'],
            opacities: new Float32Array([1, 1])
          },
          drawables: {
            count: 3,
            ids: ['HitAreaBody', 'HitAreaHead', 'PupilMasked'],
            constantFlags: new Uint8Array([0, 0, 1]),
            dynamicFlags: new Uint8Array([1, 1, 1]),
            textureIndices: new Int32Array([0, 0, 0]),
            drawOrders: new Int32Array([0, 1, 2]),
            renderOrders: new Int32Array([10, 20, 30]),
            opacities: new Float32Array([1, 1, 0.95]),
            maskCounts: new Int32Array([0, 0, 1]),
            masks: [new Int32Array([]), new Int32Array([]), new Int32Array([1])],
            vertexCounts: new Int32Array([4, 4, 4]),
            vertexPositions: [bodyVerts, headVerts, pupilVerts],
            vertexUvs: [
              new Float32Array([0, 0, 1, 0, 1, 0.45, 0, 0.45]),
              new Float32Array([0, 0.5, 1, 0.5, 1, 1, 0, 1]),
              new Float32Array([0.2, 0.65, 0.8, 0.65, 0.8, 0.85, 0.2, 0.85])
            ],
            indexCounts: new Int32Array([6, 6, 6]),
            indices: [
              new Uint16Array([0, 1, 2, 0, 2, 3]),
              new Uint16Array([0, 1, 2, 0, 2, 3]),
              new Uint16Array([0, 1, 2, 0, 2, 3])
            ]
          },
          update: function () {
            stats.updates += 1;
            var angleX = values[0] || 0;
            var angleY = values[1] || 0;
            var eyeX = values[5] || 0;
            var eyeY = values[6] || 0;
            var breath = values[9] || 0;
            shiftQuad(bodyVerts, baseBody, angleX * 0.002, breath * 0.02);
            shiftQuad(headVerts, baseHead, angleX * 0.008, angleY * 0.006);
            shiftQuad(pupilVerts, basePupil, angleX * 0.008 + eyeX * 0.08, angleY * 0.006 + eyeY * 0.06);
          },
          release: function () {
            stats.modelReleased += 1;
          }
        };
      }
    }
  };
})(typeof window !== 'undefined' ? window : globalThis);
`.trim()

const buildElectronHarnessScript = () => `'use strict'
const fs = require('node:fs')
const path = require('node:path')
const { app, BrowserWindow, ipcMain, screen } = require('electron')

const configPath = process.env.OPENPET_ELECTRON_LIVE2D_SMOKE_CONFIG
if (!configPath) {
  throw new Error('OPENPET_ELECTRON_LIVE2D_SMOKE_CONFIG is required')
}
const smokeConfig = JSON.parse(fs.readFileSync(configPath, 'utf8'))
const { repoRoot, tempDir, fixtureRoot, mockCubismCorePath, resultPath, artifactsDir } = smokeConfig

const { configureUserDataPath } = require(path.join(repoRoot, 'apps/desktop/src/services/user-data-path'))
const resolvedUserDataDir = configureUserDataPath({ app })
const normalizedExpectedTemp = process.platform === 'win32' ? path.resolve(tempDir).toLowerCase() : path.resolve(tempDir)
const normalizedActualUserData = process.platform === 'win32' ? path.resolve(resolvedUserDataDir).toLowerCase() : path.resolve(resolvedUserDataDir)
if (normalizedActualUserData !== normalizedExpectedTemp) {
  throw new Error('Expected isolated userDataDir ' + tempDir + ', got ' + resolvedUserDataDir)
}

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
const { IPC } = require(path.join(repoRoot, 'apps/desktop/src/shared/ipc-channels'))

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms))
const assertCondition = (cond, message) => {
  if (!cond) throw new Error(message)
}

const writeResult = (payload) => {
  fs.mkdirSync(path.dirname(resultPath), { recursive: true })
  fs.writeFileSync(resultPath, JSON.stringify(payload, null, 2) + '\\n', 'utf8')
}

const capturePageWithRetry = async (win, { retries = 8, delayMs = 200 } = {}) => {
  for (let attempt = 0; attempt <= retries; attempt += 1) {
    try {
      return await win.capturePage()
    } catch (err) {
      const msg = String(err && err.message ? err.message : err)
      if (attempt === retries || !/UnknownVizError/i.test(msg)) throw err
      await sleep(delayMs)
    }
  }
  return null
}

const countBitmapPixels = (nativeImage) => {
  const size = nativeImage.getSize()
  const bitmap = nativeImage.toBitmap()
  let alphaPixels = 0
  let coloredPixels = 0
  for (let i = 0; i < bitmap.length; i += 4) {
    const b = bitmap[i]
    const g = bitmap[i + 1]
    const r = bitmap[i + 2]
    const a = bitmap[i + 3]
    if (a > 10) {
      alphaPixels += 1
      if (b > 5 || g > 5 || r > 5) coloredPixels += 1
    }
  }
  return { width: size.width, height: size.height, alphaPixels, coloredPixels }
}

const CONFIGURE_ERROR_EVENTS = new Set([
  'pet.stage.configure.failed',
  'live2d.cubism.load-failed',
  'live2d.cubism.core-load-failed'
])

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

  const recordedLogs = []
  const recordAppLog = (entry) => {
    const saved = appLogService.record(entry)
    recordedLogs.push(saved)
    return saved
  }

  let petWindow = null
  const getPetWindow = () => petWindow
  const sendToPetWindow = (getW, channel, data) => {
    const win = getW()
    if (win && !win.isDestroyed()) win.webContents.send(channel, data)
  }

  petService.onAction((payload) => {
    sendToPetWindow(getPetWindow, IPC.PET_PLAY_ACTION, payload)
  })
  petService.onSay((payload) => {
    sendToPetWindow(getPetWindow, IPC.PET_SAY, payload)
  })

  registerPetRuntimeIpc({
    ipcMainService: ipcMain,
    browserWindowService: BrowserWindow,
    petService,
    appService: app,
    screenService: screen,
    getPetWindow,
    applyPetViewport,
    clampToWorkArea,
    getMovementState,
    createSettingsWindow: () => null,
    petMovementPolicy,
    persistCanonicalSettings: null,
    petChatWindowService: null,
    petBubbleChatWindowService: null,
    buildPetContextMenuItems: () => [],
    constrainPetContextMenuSize: (x) => x,
    layoutPetContextMenu: (x) => x,
    measurePetContextMenu: () => ({ width: 100, height: 100 }),
    showContextMenuWindow: () => {},
    createPetRendererSettings,
    recordAppLog,
    requestAppQuit: () => app.quit(),
    sanitizeDetails: (details) => details,
    sendToPetWindow,
    systemCursorService: null
  })

  ipcMain.handle(IPC.PET_BUBBLE_CHAT_OPEN, () => ({ ok: false, smokeStub: true }))
  ipcMain.handle(IPC.PET_BUBBLE_CHAT_SHOW_MESSAGE, () => ({ ok: true, smokeStub: true }))
  ipcMain.on(IPC.PET_QUIT, () => {})
  ipcMain.on(IPC.SETTINGS_OPEN, () => {})

  const consoleErrors = []
  const pageErrors = []

  const waitForLog = async (predicate, { sinceIndex = 0, timeoutMs = 15000, label = 'log event' } = {}) => {
    const deadline = Date.now() + timeoutMs
    while (Date.now() < deadline) {
      for (let i = sinceIndex; i < recordedLogs.length; i += 1) {
        if (predicate(recordedLogs[i])) return recordedLogs[i]
      }
      await sleep(40)
    }
    const tail = recordedLogs.slice(sinceIndex).map((item) => item.event).join(', ')
    throw new Error('Timed out waiting for ' + label + ' (seen: [' + tail + '])')
  }

  const waitFrames = async (count = 2) => {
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

  const probeRenderer = async ({ checkGlPixels = false, checkUnpackFlipY = false } = {}) => {
    return petWindow.webContents.executeJavaScript(\`new Promise((resolve) => {
      requestAnimationFrame(() => {
        const canvas = document.getElementById('pet-stage-canvas');
        const cat = document.getElementById('cat');
        const canvasStyle = getComputedStyle(canvas);
        const catStyle = getComputedStyle(cat);
        const gl = canvas.getContext('webgl2');
        const ctx2d = gl ? null : canvas.getContext('2d');
        const glType = gl ? 'webgl2' : (ctx2d ? 'canvas2d' : 'none');
        let glColoredPixels = 0;
        let glAlphaPixels = 0;
        let glError = 0;
        let unpackFlipY = null;
        if (gl) {
          glError = gl.getError();
          if (\${Boolean(checkUnpackFlipY)}) {
            unpackFlipY = gl.getParameter(gl.UNPACK_FLIP_Y_WEBGL);
          }
          if (\${Boolean(checkGlPixels)}) {
            const px = new Uint8Array(canvas.width * canvas.height * 4);
            gl.finish();
            gl.readPixels(0, 0, canvas.width, canvas.height, gl.RGBA, gl.UNSIGNED_BYTE, px);
            for (let i = 0; i < px.length; i += 4) {
              if (px[i + 3] > 10) {
                glAlphaPixels += 1;
                if (px[i] > 5 || px[i + 1] > 5 || px[i + 2] > 5) glColoredPixels += 1;
              }
            }
          }
        }
        const rect = canvas.getBoundingClientRect();
        const catRect = cat.getBoundingClientRect();
        resolve({
          canvasDisplay: canvasStyle.display,
          canvasWidth: canvas.width,
          canvasHeight: canvas.height,
          canvasRect: { left: rect.left, top: rect.top, width: rect.width, height: rect.height },
          catDisplay: catStyle.display,
          catWidth: Math.round(catRect.width || 0),
          catHeight: Math.round(catRect.height || 0),
          glType,
          glError,
          unpackFlipY,
          glAlphaPixels,
          glColoredPixels,
          hasLive2dCubismCore: Boolean(window.Live2DCubismCore),
          cubismStats: window.__cubismStubStats ? { ...window.__cubismStubStats } : null,
          rendererPageErrors: Array.isArray(window.__smokePageErrors) ? window.__smokePageErrors.slice() : []
        });
      });
    })\`)
  }

  const sampleStage = async ({ artifactName = '', checkGlPixels = false, checkUnpackFlipY = false } = {}) => {
    await waitFrames(2)
    const renderer = await probeRenderer({ checkGlPixels, checkUnpackFlipY })
    const capture = await capturePageWithRetry(petWindow)
    const bitmapStats = countBitmapPixels(capture)
    let screenshotPath = ''
    if (artifactsDir && artifactName) {
      fs.mkdirSync(artifactsDir, { recursive: true })
      screenshotPath = path.join(artifactsDir, artifactName)
      fs.writeFileSync(screenshotPath, capture.toPNG())
    }
    const nonEmptyPixels = Math.max(bitmapStats.coloredPixels, renderer.glColoredPixels || 0)
    return {
      ...renderer,
      captureWidth: bitmapStats.width,
      captureHeight: bitmapStats.height,
      captureAlphaPixels: bitmapStats.alphaPixels,
      captureColoredPixels: bitmapStats.coloredPixels,
      nonEmptyPixels,
      ...(screenshotPath ? { screenshotPath } : {})
    }
  }

  petWindow = createWindow({ load: false })
  petWindow.webContents.on('console-message', (_event, level, message) => {
    if (level >= 3) consoleErrors.push(String(message || ''))
  })
  petWindow.webContents.on('render-process-gone', (_event, details) => {
    pageErrors.push('render-process-gone:' + (details && details.reason ? details.reason : 'unknown'))
  })
  petWindow.webContents.on('did-fail-load', (_event, errorCode, errorDescription) => {
    pageErrors.push('did-fail-load:' + errorCode + ':' + errorDescription)
  })

  await loadPetWindow(petWindow)
  await petWindow.webContents.executeJavaScript(\`
    window.__smokePageErrors = [];
    window.addEventListener('error', (e) => window.__smokePageErrors.push(String(e.message || e.error || 'error')));
    window.addEventListener('unhandledrejection', (e) => window.__smokePageErrors.push(String(e.reason || 'unhandledrejection')));
  \`)
  applyWindowScale(petWindow, settingsService.get().scale)
  await waitForLog((e) => e.event === 'pet.renderer.started', { label: 'pet.renderer.started' })
  await waitForLog((e) => e.event === 'pet.action.changed', { label: 'initial legacy-cat action' })

  const importAndActivateFixture = async (folderName) => {
    const dirPath = path.join(fixtureRoot, folderName)
    const inspected = await petPackService.inspectPackDirectory(dirPath)
    assertCondition(inspected.valid === true, 'Expected valid inspection for ' + folderName + ': ' + (inspected.errors || []).join('; '))
    const imported = await petPackService.importPack(inspected.selectionId)
    const packId = imported && imported.pack && imported.pack.id
    assertCondition(Boolean(packId), 'Expected imported pack id for ' + folderName)
    await petPackService.setActivePack(packId)
    const config = reloadAndSendAnimations(getPetWindow, petService)
    return { packId, inspected, config }
  }

  // 1. live2d-open-mascot
  const s1Index = recordedLogs.length
  const openPack = await importAndActivateFixture('live2d-open-mascot')
  await waitForLog((e) => e.event === 'rig.stage.loaded', { sinceIndex: s1Index, label: 'live2d-open rig.stage.loaded' })
  await waitForLog(
    (e) => e.event === 'pet.action.changed' && e.details && e.details.renderMode === 'live2d-open',
    { sinceIndex: s1Index, label: 'live2d-open pet.action.changed' }
  )
  const step1Sample = await sampleStage({ artifactName: '01-live2d-open.png', checkGlPixels: true })
  assertCondition(step1Sample.glType === 'webgl2', 'Step 1 expected glType webgl2, got ' + step1Sample.glType)
  assertCondition(step1Sample.nonEmptyPixels > 50, 'Step 1 expected nonEmptyPixels > 50, got ' + step1Sample.nonEmptyPixels)

  // HitArea click on head
  const clickX = Math.max(1, Math.round(step1Sample.canvasRect.left + step1Sample.canvasRect.width * 0.5))
  const clickY = Math.max(1, Math.round(step1Sample.canvasRect.top + step1Sample.canvasRect.height * 0.36))
  const hitIndex = recordedLogs.length
  petWindow.webContents.sendInputEvent({ type: 'mouseMove', x: clickX, y: clickY })
  petWindow.webContents.sendInputEvent({ type: 'mouseDown', x: clickX, y: clickY, button: 'left', clickCount: 1 })
  await sleep(60)
  petWindow.webContents.sendInputEvent({ type: 'mouseUp', x: clickX, y: clickY, button: 'left', clickCount: 1 })
  const hitLog = await waitForLog((e) => e.event === 'pet.hitarea.clicked', { sinceIndex: hitIndex, label: 'pet.hitarea.clicked' })
  assertCondition(Boolean(hitLog.details && hitLog.details.hit === true), 'Expected HitArea click to hit=true, got ' + JSON.stringify(hitLog.details))

  // PET_SAY lip-sync
  const sayIndex = recordedLogs.length
  petService.say({ text: 'Hello OpenPet Live2D!', source: 'smoke-electron-live2d', ttlMs: 1800 })
  const sayLog = await waitForLog((e) => e.event === 'pet.say.legacy-ignored', { sinceIndex: sayIndex, label: 'pet.say.legacy-ignored' })
  await sleep(120)
  const step1LipSyncSample = await sampleStage({ checkGlPixels: true })
  assertCondition(step1LipSyncSample.nonEmptyPixels > 50, 'Step 1 lip-sync expected nonEmptyPixels > 50')

  // 2. skeleton-spine-runner
  const s2Index = recordedLogs.length
  const runnerPack = await importAndActivateFixture('skeleton-spine-runner')
  await waitForLog((e) => e.event === 'rig.stage.loaded', { sinceIndex: s2Index, label: 'skeleton-spine-runner rig.stage.loaded' })
  await waitForLog(
    (e) => e.event === 'pet.action.changed' && e.details && e.details.renderMode === 'skeleton-spine',
    { sinceIndex: s2Index, label: 'skeleton-spine-runner idle action' }
  )
  const step2Idle = await sampleStage({ checkGlPixels: true })
  assertCondition(step2Idle.glType === 'webgl2', 'Step 2 expected glType webgl2, got ' + step2Idle.glType)
  assertCondition(step2Idle.nonEmptyPixels > 50, 'Step 2 idle expected nonEmptyPixels > 50, got ' + step2Idle.nonEmptyPixels)

  const jumpIndex = recordedLogs.length
  petService.playAction({ actionId: 'jumping', source: 'manual' })
  await waitForLog(
    (e) => e.event === 'pet.action.changed' && e.details && e.details.nextAction === 'jumping',
    { sinceIndex: jumpIndex, label: 'skeleton-spine-runner jumping action' }
  )
  await sleep(120)
  const step2Jump = await sampleStage({ artifactName: '02-skeleton-spine-runner.png', checkGlPixels: true })
  assertCondition(step2Jump.glType === 'webgl2', 'Step 2 jump expected glType webgl2')
  assertCondition(step2Jump.nonEmptyPixels > 50, 'Step 2 jump expected nonEmptyPixels > 50, got ' + step2Jump.nonEmptyPixels)

  // 3. community-spine-42 (inspectPackDirectory + importPack -> ActionService rigData -> WebGL2 render)
  const s3Index = recordedLogs.length
  const communitySpinePack = await importAndActivateFixture('community-spine-42')
  assertCondition(
    communitySpinePack.config && communitySpinePack.config.model && communitySpinePack.config.model.rigData && communitySpinePack.config.model.rigData.format === 'openpet-rig-v1',
    'Step 3 expected ActionService model.rigData format openpet-rig-v1'
  )
  await waitForLog((e) => e.event === 'rig.stage.loaded', { sinceIndex: s3Index, label: 'community-spine-42 rig.stage.loaded' })
  await waitForLog(
    (e) => e.event === 'pet.action.changed' && e.details && e.details.renderMode === 'skeleton-spine',
    { sinceIndex: s3Index, label: 'community-spine-42 action' }
  )
  const step3Sample = await sampleStage({ artifactName: '03-community-spine-42.png', checkGlPixels: true })
  assertCondition(step3Sample.glType === 'webgl2', 'Step 3 expected glType webgl2, got ' + step3Sample.glType)
  assertCondition(step3Sample.nonEmptyPixels > 50, 'Step 3 expected nonEmptyPixels > 50, got ' + step3Sample.nonEmptyPixels)

  // 4. community-live2d-cubism WITHOUT live2dcubismcore.min.js
  const s4Index = recordedLogs.length
  const cubismPack = await importAndActivateFixture('community-live2d-cubism')
  await waitForLog((e) => e.event === 'live2d.cubism.core-missing', { sinceIndex: s4Index, label: 'live2d.cubism.core-missing' })
  await waitForLog(
    (e) => e.event === 'pet.action.changed' && e.details && e.details.renderMode === 'live2d-cubism',
    { sinceIndex: s4Index, label: 'live2d-cubism fallback action' }
  )
  const step4Sample = await sampleStage({ artifactName: '04-cubism-core-missing-fallback.png', checkGlPixels: false })
  assertCondition(step4Sample.hasLive2dCubismCore === false, 'Step 4 expected window.Live2DCubismCore absent')
  assertCondition(step4Sample.glType === 'webgl2', 'Step 4 expected shared glType webgl2, got ' + step4Sample.glType)
  assertCondition(step4Sample.nonEmptyPixels > 50, 'Step 4 expected preview-fallback nonEmptyPixels > 50, got ' + step4Sample.nonEmptyPixels)

  // 5. community-live2d-cubism WITH local mock live2dcubismcore.min.js
  const currentSettings = settingsService.get()
  settingsService.save({
    ...currentSettings,
    live2d: {
      ...(currentSettings.live2d || {}),
      enabled: true,
      cubismCorePath: mockCubismCorePath
    }
  })
  const s5Index = recordedLogs.length
  const cubismReadyConfig = reloadAndSendAnimations(getPetWindow, petService)
  assertCondition(
    typeof cubismReadyConfig.cubismCoreUrl === 'string' && cubismReadyConfig.cubismCoreUrl.startsWith('file://'),
    'Step 5 expected file:// cubismCoreUrl, got ' + cubismReadyConfig.cubismCoreUrl
  )
  await waitForLog((e) => e.event === 'live2d.cubism.core-ready', { sinceIndex: s5Index, label: 'live2d.cubism.core-ready' })
  await waitForLog(
    (e) => e.event === 'pet.action.changed' && e.details && e.details.renderMode === 'live2d-cubism',
    { sinceIndex: s5Index, label: 'live2d-cubism core-ready action' }
  )
  await sleep(140)
  const step5Sample = await sampleStage({ artifactName: '05-cubism-core-ready.png', checkGlPixels: true })
  assertCondition(step5Sample.hasLive2dCubismCore === true, 'Step 5 expected window.Live2DCubismCore loaded')
  assertCondition(step5Sample.glType === 'webgl2', 'Step 5 expected glType webgl2, got ' + step5Sample.glType)
  assertCondition(step5Sample.cubismStats && step5Sample.cubismStats.updates > 0, 'Step 5 expected cubismStats.updates > 0')
  assertCondition(step5Sample.nonEmptyPixels > 50, 'Step 5 expected nonEmptyPixels > 50, got ' + step5Sample.nonEmptyPixels)

  // 6a. Round-trip back to live2d-open-mascot (shared WebGL2 texture orientation & reuse post-Cubism)
  const s6OpenIndex = recordedLogs.length
  await petPackService.setActivePack(openPack.packId)
  reloadAndSendAnimations(getPetWindow, petService)
  await waitForLog((e) => e.event === 'rig.stage.loaded', { sinceIndex: s6OpenIndex, label: 'round-trip live2d-open rig.stage.loaded' })
  await waitForLog(
    (e) => e.event === 'pet.action.changed' && e.details && e.details.renderMode === 'live2d-open',
    { sinceIndex: s6OpenIndex, label: 'round-trip live2d-open action' }
  )
  const step6OpenSample = await sampleStage({
    artifactName: '06-roundtrip-live2d-open.png',
    checkGlPixels: true,
    checkUnpackFlipY: true
  })
  assertCondition(step6OpenSample.glType === 'webgl2', 'Step 6a expected glType webgl2')
  assertCondition(step6OpenSample.unpackFlipY === false, 'Step 6a expected UNPACK_FLIP_Y_WEBGL === false post-Cubism, got ' + step6OpenSample.unpackFlipY)
  assertCondition(step6OpenSample.nonEmptyPixels > 50, 'Step 6a expected nonEmptyPixels > 50, got ' + step6OpenSample.nonEmptyPixels)

  // 6b. Round-trip back to built-in legacy-cat
  const s6LegacyIndex = recordedLogs.length
  await petPackService.setActivePack('legacy-cat')
  reloadAndSendAnimations(getPetWindow, petService)
  await waitForLog(
    (e) => e.event === 'pet.action.changed' && (!e.details || !e.details.renderMode || e.details.renderMode === 'sprite-atlas'),
    { sinceIndex: s6LegacyIndex, label: 'round-trip legacy-cat action' }
  )
  await sleep(120)
  const step6LegacySample = await sampleStage({ artifactName: '07-roundtrip-legacy-cat.png' })
  assertCondition(step6LegacySample.canvasDisplay === 'none', 'Step 6b expected #pet-stage-canvas hidden, got ' + step6LegacySample.canvasDisplay)
  assertCondition(step6LegacySample.catDisplay !== 'none', 'Step 6b expected #cat visible, got ' + step6LegacySample.catDisplay)
  assertCondition(step6LegacySample.catWidth > 0 && step6LegacySample.catHeight > 0, 'Step 6b expected #cat non-zero size')

  const finalStats = step6LegacySample.cubismStats || {}
  assertCondition(finalStats.mocCreated >= 1, 'Expected cubism mocCreated >= 1')
  assertCondition(finalStats.modelCreated >= 1, 'Expected cubism modelCreated >= 1')
  assertCondition(finalStats.mocReleased === finalStats.mocCreated, 'Expected mocReleased === mocCreated (' + finalStats.mocReleased + ' vs ' + finalStats.mocCreated + ')')
  assertCondition(finalStats.modelReleased === finalStats.modelCreated, 'Expected modelReleased === modelCreated (' + finalStats.modelReleased + ' vs ' + finalStats.modelCreated + ')')

  const configureErrors = recordedLogs
    .filter((entry) => CONFIGURE_ERROR_EVENTS.has(entry.event))
    .map((entry) => ({ event: entry.event, details: entry.details || {} }))
  const combinedPageErrors = [...pageErrors, ...(step6LegacySample.rendererPageErrors || [])]

  assertCondition(consoleErrors.length === 0, 'Console errors detected: ' + consoleErrors.join(' | '))
  assertCondition(combinedPageErrors.length === 0, 'Page errors detected: ' + combinedPageErrors.join(' | '))
  assertCondition(configureErrors.length === 0, 'Configure errors detected: ' + JSON.stringify(configureErrors))

  return {
    ok: true,
    electronVersion: process.versions.electron || '',
    userDataDir: resolvedUserDataDir,
    transitions: {
      live2dOpen: {
        packId: openPack.packId,
        ...step1Sample,
        hitAreaClick: {
          hit: Boolean(hitLog.details && hitLog.details.hit),
          areaId: (hitLog.details && hitLog.details.areaId) || '',
          partId: (hitLog.details && hitLog.details.partId) || ''
        },
        petSayLipSync: {
          received: Boolean(sayLog),
          textChars: (sayLog.details && sayLog.details.textChars) || 0,
          nonEmptyPixelsAfterSay: step1LipSyncSample.nonEmptyPixels
        }
      },
      skeletonSpineRunner: {
        packId: runnerPack.packId,
        idle: step2Idle,
        jumping: step2Jump
      },
      communitySpine42: {
        packId: communitySpinePack.packId,
        rigFormat: communitySpinePack.config.model.rigData.format,
        partCount: communitySpinePack.config.model.rigData.parts.length,
        ...step3Sample
      },
      cubismCoreMissing: {
        packId: cubismPack.packId,
        coreMissingDiagnostic: true,
        ...step4Sample
      },
      cubismCoreReady: {
        packId: cubismPack.packId,
        coreReadyDiagnostic: true,
        cubismCoreUrlScheme: 'file:',
        ...step5Sample
      },
      roundTrip: {
        live2dOpen: step6OpenSample,
        legacyCat: step6LegacySample
      }
    },
    cubismLifecycle: finalStats,
    consoleErrors,
    pageErrors: combinedPageErrors,
    configureErrors
  }
}

app.whenReady()
  .then(run)
  .then((report) => {
    writeResult(report)
    app.quit()
  })
  .catch((error) => {
    writeResult({
      ok: false,
      error: error && error.message ? error.message : String(error),
      stack: error && error.stack ? error.stack : ''
    })
    app.exit(1)
  })
`

const appendBounded = (chunks, state, chunk, limit = MAX_CAPTURE_CHARS) => {
  const text = Buffer.isBuffer(chunk) ? chunk.toString('utf8') : String(chunk ?? '')
  if (state.chars >= limit) {
    state.truncated = true
    return
  }
  const slice = text.slice(0, limit - state.chars)
  if (slice) {
    chunks.push(slice)
    state.chars += slice.length
  }
  if (text.length > slice.length) state.truncated = true
}

/**
 * Run the full 6-transition real Electron Live2D E2E smoke test in an isolated temp directory.
 * @param {{ repoRoot?: string, artifactsDir?: string, timeoutMs?: number, electronPath?: string }} [options]
 * @returns {Promise<object>}
 */
async function runElectronLive2dSmoke({
  repoRoot = DEFAULT_REPO_ROOT,
  artifactsDir = '',
  timeoutMs = DEFAULT_TIMEOUT_MS,
  electronPath = ''
} = {}) {
  const resolvedRoot = path.resolve(repoRoot || DEFAULT_REPO_ROOT)
  if (!Number.isFinite(timeoutMs) || timeoutMs <= 0) {
    throw createTypedError('timeoutMs must be a positive number', 'INVALID_ARGS', 'SmokeArgsError')
  }

  let executablePath = ''
  if (typeof electronPath === 'string' && electronPath.trim()) {
    const candidate = path.resolve(electronPath.trim())
    if (!isExistingFile(candidate)) {
      throw createTypedError(
        `Electron executable not found at: ${candidate}`,
        'ELECTRON_NOT_FOUND',
        'ElectronExecutableNotFoundError'
      )
    }
    executablePath = candidate
  } else {
    executablePath = resolveElectronExecutable(resolvedRoot)
  }

  const resolvedArtifactsDir = artifactsDir ? path.resolve(artifactsDir) : ''
  if (resolvedArtifactsDir) {
    fs.mkdirSync(resolvedArtifactsDir, { recursive: true })
  }

  const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'openpet-electron-live2d-smoke-'))
  try {
    const mockCubismCorePath = path.join(tempDir, 'live2dcubismcore.min.js')
    const harnessPath = path.join(tempDir, 'smoke-harness.js')
    const configPath = path.join(tempDir, 'smoke-config.json')
    const resultPath = path.join(tempDir, 'smoke-result.json')

    fs.writeFileSync(mockCubismCorePath, `${buildMockCubismCoreScript()}\n`, 'utf8')
    fs.writeFileSync(harnessPath, buildElectronHarnessScript(), 'utf8')
    fs.writeFileSync(configPath, JSON.stringify({
      repoRoot: resolvedRoot,
      tempDir,
      fixtureRoot: path.join(resolvedRoot, 'tests', 'fixtures', 'rig-packs'),
      mockCubismCorePath,
      resultPath,
      artifactsDir: resolvedArtifactsDir
    }, null, 2), 'utf8')

    const childEnv = { ...process.env }
    delete childEnv.ELECTRON_RUN_AS_NODE
    childEnv.OPENPET_USER_DATA_DIR = tempDir
    childEnv.OPENPET_ELECTRON_LIVE2D_SMOKE_CONFIG = configPath

    const spawnArgs = [
      harnessPath,
      `--user-data-dir=${tempDir}`
    ]

    const childResult = await new Promise((resolve, reject) => {
      const stdoutChunks = []
      const stderrChunks = []
      const stdoutState = { chars: 0, truncated: false }
      const stderrState = { chars: 0, truncated: false }
      let settled = false
      let timedOut = false
      let killTimer = null

      const child = spawn(executablePath, spawnArgs, {
        cwd: resolvedRoot,
        env: childEnv,
        windowsHide: true,
        stdio: ['ignore', 'pipe', 'pipe']
      })

      child.stdout?.on('data', (chunk) => appendBounded(stdoutChunks, stdoutState, chunk))
      child.stderr?.on('data', (chunk) => appendBounded(stderrChunks, stderrState, chunk))

      const timeoutHandle = setTimeout(() => {
        timedOut = true
        try { child.kill('SIGTERM') } catch {}
        killTimer = setTimeout(() => {
          try { child.kill('SIGKILL') } catch {}
        }, 2000)
        killTimer.unref?.()
      }, Math.round(timeoutMs))
      timeoutHandle.unref?.()

      const finish = (err, exitInfo) => {
        if (settled) return
        settled = true
        clearTimeout(timeoutHandle)
        if (killTimer) clearTimeout(killTimer)
        if (err) {
          reject(err)
          return
        }
        resolve({
          ...exitInfo,
          timedOut,
          stdout: stdoutChunks.join(''),
          stderr: stderrChunks.join('')
        })
      }

      child.once('error', (error) => {
        finish(createTypedError(
          `Failed to spawn Electron smoke process (${executablePath}): ${error.message || error}`,
          'ELECTRON_SPAWN_FAILED',
          'ElectronSmokeError'
        ))
      })

      child.once('close', (code, signal) => {
        finish(null, { code, signal })
      })
    })

    if (childResult.timedOut) {
      const tail = [childResult.stderr.trim(), childResult.stdout.trim()].filter(Boolean).join(' | ').slice(-1000)
      throw createTypedError(
        `Electron Live2D smoke timed out after ${Math.round(timeoutMs)}ms${tail ? ` (${tail})` : ''}`,
        'ELECTRON_SMOKE_TIMEOUT',
        'ElectronSmokeTimeoutError'
      )
    }

    let report = null
    if (fs.existsSync(resultPath)) {
      try {
        report = JSON.parse(fs.readFileSync(resultPath, 'utf8'))
      } catch (parseError) {
        throw createTypedError(
          `Failed to parse Electron smoke result JSON: ${parseError.message || parseError}`,
          'ELECTRON_SMOKE_INVALID_OUTPUT',
          'ElectronSmokeError'
        )
      }
    }

    if (childResult.code !== 0 || !report || report.ok !== true) {
      const detail = report?.error
        || [childResult.stderr.trim(), childResult.stdout.trim()].filter(Boolean).join(' | ')
        || `exit code ${childResult.code} (signal ${childResult.signal || 'none'})`
      throw createTypedError(
        `Electron Live2D smoke failed: ${detail}`,
        'ELECTRON_SMOKE_FAILED',
        'ElectronSmokeError'
      )
    }

    return report
  } finally {
    fs.rmSync(tempDir, { recursive: true, force: true, maxRetries: 8, retryDelay: 60 })
  }
}

const formatSummaryLine = (report) => {
  const t = report.transitions
  return [
    '[smoke-electron-live2d] PASS:',
    `electron=${report.electronVersion || 'unknown'}`,
    `live2d-open=${t.live2dOpen.nonEmptyPixels}px(${t.live2dOpen.glType},hit=${t.live2dOpen.hitAreaClick.areaId || 'ok'})`,
    `spine=${t.skeletonSpineRunner.idle.nonEmptyPixels}px/${t.skeletonSpineRunner.jumping.nonEmptyPixels}px`,
    `community-spine=${t.communitySpine42.nonEmptyPixels}px`,
    `cubism-missing=${t.cubismCoreMissing.nonEmptyPixels}px`,
    `cubism-ready=${t.cubismCoreReady.nonEmptyPixels}px(updates=${t.cubismCoreReady.cubismStats?.updates || 0})`,
    `roundtrip=${t.roundTrip.live2dOpen.nonEmptyPixels}px`,
    `released=${report.cubismLifecycle.mocReleased}/${report.cubismLifecycle.mocCreated}`
  ].join(' ')
}

if (require.main === module) {
  Promise.resolve()
    .then(async () => {
      const options = parseArgs(process.argv.slice(2))
      if (options.help) {
        console.log(usage())
        return
      }
      const report = await runElectronLive2dSmoke({
        repoRoot: DEFAULT_REPO_ROOT,
        artifactsDir: options.artifactsDir,
        timeoutMs: options.timeoutMs
      })
      if (options.json) {
        console.log(JSON.stringify(report, null, 2))
      } else {
        console.log(formatSummaryLine(report))
      }
    })
    .catch((err) => {
      console.error(err?.stack || err?.message || String(err))
      process.exit(1)
    })
}

module.exports = {
  parseArgs,
  resolveElectronExecutable,
  runElectronLive2dSmoke,
  buildMockCubismCoreScript
}
