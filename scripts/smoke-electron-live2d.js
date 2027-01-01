#!/usr/bin/env node
'use strict'

const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')
const { spawn } = require('node:child_process')

const DEFAULT_REPO_ROOT = path.resolve(__dirname, '..')
const DEFAULT_TIMEOUT_MS = 90000
const MAX_CAPTURE_CHARS = 64 * 1024

const computeStepTimeoutMs = (totalTimeoutMs) => (
  Math.min(45000, Math.max(15000, Math.floor((Number(totalTimeoutMs) || DEFAULT_TIMEOUT_MS) / 4)))
)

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
  '  --no-sandbox             Pass --no-sandbox to Electron (opt-in; or OPENPET_ELECTRON_SMOKE_NO_SANDBOX=1)',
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
 * @returns {{ json: boolean, artifactsDir: string, timeoutMs: number, noSandbox: boolean, help: boolean }}
 */
const parseArgs = (argv = process.argv.slice(2)) => {
  if (!Array.isArray(argv)) {
    throw createTypedError('Arguments must be an array', 'INVALID_ARGS', 'SmokeArgsError')
  }
  const options = {
    json: false,
    artifactsDir: '',
    timeoutMs: DEFAULT_TIMEOUT_MS,
    noSandbox: false,
    help: false
  }

  for (let i = 0; i < argv.length; i += 1) {
    const arg = String(argv[i] ?? '')
    if (arg === '--json') {
      options.json = true
    } else if (arg === '--no-sandbox') {
      options.noSandbox = true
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

const copyDirectoryRecursive = (srcDir, dstDir) => {
  fs.mkdirSync(dstDir, { recursive: true })
  for (const entry of fs.readdirSync(srcDir, { withFileTypes: true })) {
    const srcPath = path.join(srcDir, entry.name)
    const dstPath = path.join(dstDir, entry.name)
    if (entry.isDirectory()) {
      copyDirectoryRecursive(srcPath, dstPath)
    } else if (entry.isFile()) {
      fs.copyFileSync(srcPath, dstPath)
    }
  }
}

/**
 * Create an enriched community .model3.json pack directory in tempDir with
 * .cdi3.json, 2D pendulum .physics3.json, .pose3.json, Bezier/InverseStepped/Model motions,
 * and multi-motion Wave group for motionGroup/motionIndex dispatch verification.
 * @param {string} sourceDir
 * @param {string} targetDir
 * @returns {string}
 */
const buildEnrichedCommunityCubismPack = (sourceDir, targetDir) => {
  copyDirectoryRecursive(sourceDir, targetDir)

  fs.writeFileSync(path.join(targetDir, 'Mascot.model3.json'), `${JSON.stringify({
    Version: 4,
    FileReferences: {
      Moc: 'Mascot.moc3',
      Textures: ['textures/tex00.png'],
      Physics: 'Mascot.physics3.json',
      Pose: 'Mascot.pose3.json',
      DisplayInfo: 'Mascot.cdi3.json',
      UserData: 'Mascot.userdata3.json',
      Expressions: [
        { Name: 'happy', File: 'expressions/happy.exp3.json' }
      ],
      Motions: {
        Idle: [{ File: 'motions/idle.motion3.json' }],
        Wave: [
          { File: 'motions/wave.motion3.json', Sound: 'sounds/wave.wav' },
          { File: 'motions/wave_alt.motion3.json' }
        ]
      }
    },
    Groups: [
      { Target: 'Parameter', Name: 'EyeBlink', Ids: ['ParamEyeLOpen', 'ParamEyeROpen'] },
      { Target: 'Parameter', Name: 'LipSync', Ids: ['ParamMouthOpenY'] }
    ],
    HitAreas: [
      { Id: 'HitAreaHead', Name: 'Head' },
      { Id: 'HitAreaBody', Name: 'Body' }
    ]
  }, null, 2)}\n`, 'utf8')

  fs.writeFileSync(path.join(targetDir, 'Mascot.cdi3.json'), `${JSON.stringify({
    Version: 3,
    Parameters: [
      { Id: 'ParamAngleX', GroupId: 'ParamGroupHead', Name: 'Head Yaw' },
      { Id: 'ParamAngleY', GroupId: 'ParamGroupHead', Name: 'Head Pitch' },
      { Id: 'ParamHairFront', GroupId: 'ParamGroupHair', Name: 'Front Hair' },
      { Id: 'ParamMouthForm', GroupId: 'ParamGroupMouth', Name: 'Mouth Form' }
    ],
    ParameterGroups: [
      { Id: 'ParamGroupHead', Name: 'Head' },
      { Id: 'ParamGroupHair', Name: 'Hair' },
      { Id: 'ParamGroupMouth', Name: 'Mouth' }
    ],
    Parts: [
      { Id: 'PartHead', Name: 'Head Part' },
      { Id: 'PartBody', Name: 'Body Part' },
      { Id: 'PartArmA', Name: 'Arm Pose A' },
      { Id: 'PartArmB', Name: 'Arm Pose B' }
    ]
  }, null, 2)}\n`, 'utf8')

  fs.writeFileSync(path.join(targetDir, 'Mascot.pose3.json'), `${JSON.stringify({
    Type: 'Live2D Pose',
    FadeInTime: 0.2,
    Groups: [
      [
        { Id: 'PartArmA', Link: [] },
        { Id: 'PartArmB', Link: [] }
      ]
    ]
  }, null, 2)}\n`, 'utf8')

  fs.writeFileSync(path.join(targetDir, 'Mascot.physics3.json'), `${JSON.stringify({
    Version: 3,
    Meta: {
      PhysicsSettingCount: 1,
      Fps: 60,
      EffectiveForces: {
        Gravity: { X: 0, Y: -1 },
        Wind: { X: 0.2, Y: 0 }
      }
    },
    PhysicsSettings: [
      {
        Id: 'HairFront2D',
        Input: [
          { Source: { Target: 'Parameter', Id: 'ParamAngleX' }, Weight: 100, Type: 'X', Reflect: false },
          { Source: { Target: 'Parameter', Id: 'ParamAngleY' }, Weight: 60, Type: 'Y', Reflect: false },
          { Source: { Target: 'Parameter', Id: 'ParamAngleZ' }, Weight: 50, Type: 'Angle', Reflect: false }
        ],
        Output: [
          { Destination: { Target: 'Parameter', Id: 'ParamHairFront' }, VertexIndex: 1, Scale: 12, Weight: 100, Type: 'Angle', Reflect: false }
        ],
        Normalization: {
          Position: { Minimum: -10, Default: 0, Maximum: 10 },
          Angle: { Minimum: -10, Default: 0, Maximum: 10 }
        },
        Vertices: [
          { Position: { X: 0, Y: 0 }, Mobility: 1, Delay: 0.8, Acceleration: 1.2, Radius: 0 },
          { Position: { X: 0, Y: -10 }, Mobility: 1, Delay: 0.9, Acceleration: 1.4, Radius: 10 },
          { Position: { X: 0, Y: -22 }, Mobility: 1.1, Delay: 1.0, Acceleration: 1.5, Radius: 12 }
        ]
      }
    ]
  }, null, 2)}\n`, 'utf8')

  fs.writeFileSync(path.join(targetDir, 'Mascot.userdata3.json'), `${JSON.stringify({
    Version: 3,
    Meta: { UserDataCount: 1 },
    UserData: [
      { Target: 'ArtMesh', Id: 'HitAreaHead', Value: 'head-meta' }
    ]
  }, null, 2)}\n`, 'utf8')

  fs.mkdirSync(path.join(targetDir, 'sounds'), { recursive: true })
  const wavSampleRate = 16000
  const wavSamples = 800
  const wavDataSize = wavSamples * 2
  const wavBuf = Buffer.alloc(44 + wavDataSize)
  wavBuf.write('RIFF', 0)
  wavBuf.writeUInt32LE(36 + wavDataSize, 4)
  wavBuf.write('WAVE', 8)
  wavBuf.write('fmt ', 12)
  wavBuf.writeUInt32LE(16, 16)
  wavBuf.writeUInt16LE(1, 20)
  wavBuf.writeUInt16LE(1, 22)
  wavBuf.writeUInt32LE(wavSampleRate, 24)
  wavBuf.writeUInt32LE(wavSampleRate * 2, 28)
  wavBuf.writeUInt16LE(2, 32)
  wavBuf.writeUInt16LE(16, 34)
  wavBuf.write('data', 36)
  wavBuf.writeUInt32LE(wavDataSize, 40)
  for (let i = 0; i < wavSamples; i += 1) {
    wavBuf.writeInt16LE(Math.round(Math.sin((2 * Math.PI * 440 * i) / wavSampleRate) * 6000), 44 + i * 2)
  }
  fs.writeFileSync(path.join(targetDir, 'sounds', 'wave.wav'), wavBuf)

  fs.mkdirSync(path.join(targetDir, 'motions'), { recursive: true })
  fs.writeFileSync(path.join(targetDir, 'motions', 'idle.motion3.json'), `${JSON.stringify({
    Version: 3,
    Meta: { Duration: 1.8, Loop: true },
    Curves: [
      { Target: 'Parameter', Id: 'ParamAngleZ', Segments: [0, -3, 1, 0.3, 4, 0.6, 4, 0.9, 3, 0, 1.8, -3] },
      { Target: 'Parameter', Id: 'ParamAngleY', Segments: [0, 0, 3, 0.9, 2.5, 0, 1.8, 0] },
      { Target: 'Model', Id: 'Opacity', Segments: [0, 0.94, 1, 0.2, 0.97, 0.4, 1.0, 0.6, 1.0] },
      { Target: 'Model', Id: 'EyeBlink', Segments: [0, 1.0, 0, 1.8, 0.9] },
      { Target: 'Model', Id: 'LipSync', Segments: [0, 0.0, 3, 0.4, 0.15] }
    ]
  }, null, 2)}\n`, 'utf8')

  fs.writeFileSync(path.join(targetDir, 'motions', 'wave.motion3.json'), `${JSON.stringify({
    Version: 3,
    Meta: { Duration: 1.0, Loop: false },
    Curves: [
      { Target: 'Parameter', Id: 'ParamAngleX', Segments: [0, 0, 1, 0.25, 16, 0.65, -14, 1.0, 0] },
      { Target: 'Parameter', Id: 'ParamMouthForm', Segments: [0, 0, 3, 0.5, 0.4] },
      { Target: 'Model', Id: 'Opacity', Segments: [0, 0.96, 0, 0.5, 1.0, 0, 1.0, 1.0] }
    ]
  }, null, 2)}\n`, 'utf8')

  fs.writeFileSync(path.join(targetDir, 'motions', 'wave_alt.motion3.json'), `${JSON.stringify({
    Version: 3,
    Meta: { Duration: 0.9, Loop: false },
    Curves: [
      { Target: 'Parameter', Id: 'ParamAngleX', Segments: [0, 0, 1, 0.2, -14, 0.6, 14, 0.9, 0] },
      { Target: 'PartOpacity', Id: 'PartArmB', Segments: [0, 0, 3, 0.1, 1.0] },
      { Target: 'Model', Id: 'EyeBlink', Segments: [0, 1.0, 3, 0.2, 0.85] }
    ]
  }, null, 2)}\n`, 'utf8')

  return targetDir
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
    updates: 0,
    lastHairFront: 0,
    lastAngleX: 0,
    lastPartOpacities: [1, 1, 1, 0]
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
    'ParamHairFront',
    'ParamBodyAngleX'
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
        var partOpacities = new Float32Array([1, 1, 1, 0]);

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
            count: 4,
            ids: ['PartHead', 'PartBody', 'PartArmA', 'PartArmB'],
            opacities: partOpacities
          },
          drawables: {
            count: 3,
            ids: ['HitAreaBody', 'HitAreaHead', 'PupilMasked'],
            // Exercise both double-sided (0x04) and single-sided CCW culling paths.
            constantFlags: new Uint8Array([0x04, 0, 1]),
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
              // Y-up quad vertices are TL -> TR -> BR -> BL, so [0, 3, 2, 0, 2, 1] is CCW.
              new Uint16Array([0, 3, 2, 0, 2, 1]),
              new Uint16Array([0, 3, 2, 0, 2, 1]),
              new Uint16Array([0, 3, 2, 0, 2, 1])
            ]
          },
          update: function () {
            stats.updates += 1;
            var angleX = values[0] || 0;
            var angleY = values[1] || 0;
            var eyeX = values[5] || 0;
            var eyeY = values[6] || 0;
            var breath = values[9] || 0;
            stats.lastAngleX = angleX;
            stats.lastHairFront = values[10] || 0;
            stats.lastPartOpacities = [partOpacities[0], partOpacities[1], partOpacities[2], partOpacities[3]];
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
const { app, BrowserWindow, ipcMain, screen, session } = require('electron')

const configPath = process.env.OPENPET_ELECTRON_LIVE2D_SMOKE_CONFIG
if (!configPath) {
  throw new Error('OPENPET_ELECTRON_LIVE2D_SMOKE_CONFIG is required')
}
const smokeConfig = JSON.parse(fs.readFileSync(configPath, 'utf8'))
const { repoRoot, tempDir, fixtureRoot, enrichedCubismDir, mockCubismCorePath, smokePreloadPath, resultPath, artifactsDir } = smokeConfig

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
const { buildPetContextMenuItems } = require(path.join(repoRoot, 'apps/desktop/src/windows/pet-context-menu-model'))
const {
  constrainPetContextMenuSize,
  layoutPetContextMenu,
  measurePetContextMenu
} = require(path.join(repoRoot, 'apps/desktop/src/windows/pet-context-menu-layout'))
const { IPC } = require(path.join(repoRoot, 'apps/desktop/src/shared/ipc-channels'))

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms))
const assertCondition = (cond, message) => {
  if (!cond) throw new Error(message)
}
const assertFiniteStageBounds = (sample, label) => {
  const rect = sample && sample.canvasRect
  assertCondition(
    Boolean(
      rect
      && Number.isFinite(rect.left)
      && Number.isFinite(rect.top)
      && Number.isFinite(rect.width)
      && Number.isFinite(rect.height)
      && rect.width > 0
      && rect.height > 0
    ),
    label + ' expected finite non-zero canvasRect bounds, got ' + JSON.stringify(rect)
  )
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

const defaultStepTimeoutMs = Math.min(45000, Math.max(15000, Math.floor((Number(smokeConfig.timeoutMs) || 90000) / 4)))
const recordedLogs = []
const consoleErrors = []
const pageErrors = []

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

  let capturedMenuItems = null
  let playActionIpcHandler = null
  const smokeIpcMain = {
    handle(channel, handler) {
      if (channel === IPC.PET_PLAY_ACTION) playActionIpcHandler = handler
      return ipcMain.handle(channel, handler)
    },
    on(channel, listener) {
      return ipcMain.on(channel, listener)
    },
    removeHandler(channel) {
      return ipcMain.removeHandler(channel)
    }
  }
  registerPetRuntimeIpc({
    ipcMainService: smokeIpcMain,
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
    buildPetContextMenuItems,
    constrainPetContextMenuSize,
    layoutPetContextMenu,
    measurePetContextMenu,
    showContextMenuWindow: ({ items }) => {
      capturedMenuItems = Array.isArray(items) ? items : []
    },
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

  const waitForLog = async (predicate, { sinceIndex = 0, timeoutMs = defaultStepTimeoutMs, label = 'log event' } = {}) => {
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

  if (smokePreloadPath) {
    if (typeof session.defaultSession.registerPreloadScript === 'function') {
      session.defaultSession.registerPreloadScript({ type: 'frame', filePath: smokePreloadPath })
    } else if (typeof session.defaultSession.setPreloads === 'function') {
      session.defaultSession.setPreloads([smokePreloadPath])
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

  const importAndActivatePath = async (dirPath, label) => {
    const inspected = await petPackService.inspectPackDirectory(dirPath)
    assertCondition(inspected.valid === true, 'Expected valid inspection for ' + label + ': ' + (inspected.errors || []).join('; '))
    const imported = await petPackService.importPack(inspected.selectionId)
    const packId = imported && imported.pack && imported.pack.id
    assertCondition(Boolean(packId), 'Expected imported pack id for ' + label)
    await petPackService.setActivePack(packId)
    const config = reloadAndSendAnimations(getPetWindow, petService)
    return { packId, inspected, config }
  }

  const importAndActivateFixture = (folderName) => importAndActivatePath(path.join(fixtureRoot, folderName), folderName)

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

  // Wave 19: live2d-open left facing + mirrored hitTest + drag/landing motionState + autonomousMicroLife toggle
  await petWindow.webContents.executeJavaScript(\`
    window.__smokeStageController && window.__smokeStageController.setFacing(-1, { immediate: true });
  \`)
  const step1LeftSample = await sampleStage({ checkGlPixels: true })
  assertCondition(step1LeftSample.glError === 0, 'Step 1 left-facing expected glError === 0, got ' + step1LeftSample.glError)
  assertCondition(step1LeftSample.nonEmptyPixels > 50, 'Step 1 left-facing expected nonEmptyPixels > 50, got ' + step1LeftSample.nonEmptyPixels)
  const leftHeadCheck = await petWindow.webContents.executeJavaScript(\`
    (function () {
      var canvas = document.getElementById('pet-stage-canvas');
      var ctrl = window.__smokeStageController;
      if (!canvas || !ctrl) return null;
      var rect = canvas.getBoundingClientRect();
      return {
        hitResult: ctrl.hitTest(rect.left + rect.width * 0.44, rect.top + rect.height * 0.36, { notify: false }),
        inspector: ctrl.getInspectorState()
      };
    })()
  \`)
  assertCondition(
    Boolean(leftHeadCheck && leftHeadCheck.hitResult && leftHeadCheck.hitResult.hit === true && leftHeadCheck.hitResult.areaId === 'head'),
    'Step 1 mirrored head hitTest expected hit=true areaId=head, got ' + JSON.stringify(leftHeadCheck && leftHeadCheck.hitResult)
  )
  assertCondition(
    Boolean(leftHeadCheck && leftHeadCheck.inspector && leftHeadCheck.inspector.facing === -1 && leftHeadCheck.inspector.facingScale < 0),
    'Step 1 left-facing inspector expected facing=-1 facingScale<0, got ' + JSON.stringify(leftHeadCheck && leftHeadCheck.inspector)
  )
  await petWindow.webContents.executeJavaScript(\`
    window.__smokeStageController && window.__smokeStageController.setFacing(1, { immediate: true });
  \`)
  await waitFrames(2)

  await petWindow.webContents.executeJavaScript(\`
    (function () {
      var ctrl = window.__smokeStageController;
      if (!ctrl) return false;
      ctrl.setMotionState({ dragging: true, velocityX: 600, airborne: true });
      return true;
    })()
  \`)
  await waitFrames(2)
  await petWindow.webContents.executeJavaScript(\`
    (function () {
      var ctrl = window.__smokeStageController;
      if (!ctrl) return false;
      ctrl.setMotionState({ dragging: false, airborne: false, landingImpact: 0.85 });
      return true;
    })()
  \`)
  await waitFrames(2)
  const openMotionCheck = await petWindow.webContents.executeJavaScript(\`
    (function () {
      var ctrl = window.__smokeStageController;
      if (!ctrl) return null;
      var initial = ctrl.getInspectorState();
      var defaultAuto = Boolean(initial && initial.runtimeOptions && initial.runtimeOptions.autonomousMicroLife);
      ctrl.setRuntimeOptions({ autonomousMicroLife: false });
      var disabledInspector = ctrl.getInspectorState();
      var disabledAuto = Boolean(disabledInspector && disabledInspector.runtimeOptions && disabledInspector.runtimeOptions.autonomousMicroLife);
      ctrl.setRuntimeOptions({ autonomousMicroLife: true });
      var restoredInspector = ctrl.getInspectorState();
      return {
        inspector: restoredInspector,
        autonomousMicroLifeDefault: defaultAuto,
        autonomousMicroLifeDisabled: disabledAuto,
        autonomousMicroLifeRestored: Boolean(restoredInspector && restoredInspector.runtimeOptions && restoredInspector.runtimeOptions.autonomousMicroLife)
      };
    })()
  \`)
  assertCondition(
    Boolean(
      openMotionCheck
      && openMotionCheck.inspector
      && typeof openMotionCheck.inspector.facing === 'number'
      && typeof openMotionCheck.inspector.facingScale === 'number'
      && openMotionCheck.inspector.motionState
      && typeof openMotionCheck.inspector.motionState === 'object'
      && openMotionCheck.autonomousMicroLifeDefault === true
      && openMotionCheck.autonomousMicroLifeDisabled === false
      && openMotionCheck.autonomousMicroLifeRestored === true
    ),
    'Step 1 Wave 19 motion/micro-life inspector check failed: ' + JSON.stringify(openMotionCheck)
  )

  // Wave 20: live2d-open debugOverlay toggle check (true -> render -> glError === 0 -> false)
  await petWindow.webContents.executeJavaScript(\`
    window.__smokeStageController && window.__smokeStageController.setRuntimeOptions({ debugOverlay: true });
  \`)
  const step1OverlayOnSample = await sampleStage({ checkGlPixels: true })
  const openOverlayOnInspector = await petWindow.webContents.executeJavaScript('window.__smokeStageController && window.__smokeStageController.getInspectorState()')
  assertCondition(step1OverlayOnSample.glError === 0, 'Step 1 debugOverlay=true expected glError === 0, got ' + step1OverlayOnSample.glError)
  assertCondition(step1OverlayOnSample.nonEmptyPixels > 50, 'Step 1 debugOverlay=true expected nonEmptyPixels > 50, got ' + step1OverlayOnSample.nonEmptyPixels)
  assertCondition(
    Boolean(openOverlayOnInspector && openOverlayOnInspector.runtimeOptions && openOverlayOnInspector.runtimeOptions.debugOverlay === true),
    'Step 1 expected inspector.runtimeOptions.debugOverlay=true, got ' + JSON.stringify(openOverlayOnInspector && openOverlayOnInspector.runtimeOptions)
  )
  await petWindow.webContents.executeJavaScript(\`
    window.__smokeStageController && window.__smokeStageController.setRuntimeOptions({ debugOverlay: false });
  \`)
  const step1OverlayOffSample = await sampleStage({ checkGlPixels: true })
  const openOverlayOffInspector = await petWindow.webContents.executeJavaScript('window.__smokeStageController && window.__smokeStageController.getInspectorState()')
  assertCondition(step1OverlayOffSample.glError === 0, 'Step 1 debugOverlay=false expected glError === 0, got ' + step1OverlayOffSample.glError)
  assertCondition(
    Boolean(openOverlayOffInspector && openOverlayOffInspector.runtimeOptions && openOverlayOffInspector.runtimeOptions.debugOverlay === false),
    'Step 1 expected inspector.runtimeOptions.debugOverlay=false, got ' + JSON.stringify(openOverlayOffInspector && openOverlayOffInspector.runtimeOptions)
  )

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
  assertCondition(step2Idle.glError === 0, 'Step 2 idle expected glError === 0, got ' + step2Idle.glError)
  assertCondition(step2Idle.nonEmptyPixels > 50, 'Step 2 idle expected nonEmptyPixels > 50, got ' + step2Idle.nonEmptyPixels)
  assertFiniteStageBounds(step2Idle, 'Step 2 idle')

  const jumpIndex = recordedLogs.length
  petService.playAction({ actionId: 'jumping', source: 'manual' })
  await waitForLog(
    (e) => e.event === 'pet.action.changed' && e.details && e.details.nextAction === 'jumping',
    { sinceIndex: jumpIndex, label: 'skeleton-spine-runner jumping action' }
  )
  await sleep(120)
  const step2Jump = await sampleStage({ artifactName: '02-skeleton-spine-runner.png', checkGlPixels: true })
  assertCondition(step2Jump.glType === 'webgl2', 'Step 2 jump expected glType webgl2')
  assertCondition(step2Jump.glError === 0, 'Step 2 jump expected glError === 0, got ' + step2Jump.glError)
  assertCondition(step2Jump.nonEmptyPixels > 50, 'Step 2 jump expected nonEmptyPixels > 50, got ' + step2Jump.nonEmptyPixels)
  assertFiniteStageBounds(step2Jump, 'Step 2 jump')

  // Wave 20: Spine moving timeline check (walk acceleration / non-empty pixels / finite bounds)
  await petWindow.webContents.executeJavaScript(\`
    window.__smokeStageController && window.__smokeStageController.setMotionState({ moving: true, velocityX: 140, velocityY: 0 });
  \`)
  await sleep(140)
  const step2Walk = await sampleStage({ checkGlPixels: true })
  assertCondition(step2Walk.glType === 'webgl2', 'Step 2 walk expected glType webgl2')
  assertCondition(step2Walk.glError === 0, 'Step 2 walk expected glError === 0, got ' + step2Walk.glError)
  assertCondition(step2Walk.nonEmptyPixels > 50, 'Step 2 walk expected nonEmptyPixels > 50, got ' + step2Walk.nonEmptyPixels)
  assertFiniteStageBounds(step2Walk, 'Step 2 walk')
  await petWindow.webContents.executeJavaScript(\`
    window.__smokeStageController && window.__smokeStageController.setMotionState({ moving: false, velocityX: 0, velocityY: 0 });
  \`)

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
  assertCondition(step3Sample.glError === 0, 'Step 3 expected glError === 0, got ' + step3Sample.glError)
  assertCondition(step3Sample.nonEmptyPixels > 50, 'Step 3 expected nonEmptyPixels > 50, got ' + step3Sample.nonEmptyPixels)
  assertFiniteStageBounds(step3Sample, 'Step 3 community-spine-42')
  await sleep(160)
  const step3TimelineSample = await sampleStage({ checkGlPixels: true })
  assertCondition(step3TimelineSample.glError === 0, 'Step 3 timeline advance expected glError === 0, got ' + step3TimelineSample.glError)
  assertCondition(step3TimelineSample.nonEmptyPixels > 50, 'Step 3 timeline advance expected nonEmptyPixels > 50, got ' + step3TimelineSample.nonEmptyPixels)
  assertFiniteStageBounds(step3TimelineSample, 'Step 3 community-spine-42 timeline')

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

  // 5b. Enriched community .model3.json (.cdi3.json + 2D pendulum .physics3.json + .pose3.json + Bezier/InverseStepped/Model motions + motionGroup/motionIndex + context menu expression)
  const s5bIndex = recordedLogs.length
  const enrichedPack = await importAndActivatePath(enrichedCubismDir, 'enriched-community-cubism')
  const enrichedRigSummary = enrichedPack.inspected && enrichedPack.inspected.pack && enrichedPack.inspected.pack.rigSummary
  assertCondition(Boolean(enrichedRigSummary), 'Step 5b expected enriched rigSummary')
  assertCondition(enrichedRigSummary.hasDisplayInfo === true, 'Step 5b expected hasDisplayInfo=true')
  assertCondition(enrichedRigSummary.hasUserData === true, 'Step 5b expected hasUserData=true')
  assertCondition(enrichedRigSummary.userDataCount === 1, 'Step 5b expected userDataCount=1, got ' + enrichedRigSummary.userDataCount)
  assertCondition(enrichedRigSummary.hasPhysics === true, 'Step 5b expected hasPhysics=true')
  assertCondition(enrichedRigSummary.hasPose === true, 'Step 5b expected hasPose=true')
  assertCondition(enrichedRigSummary.parameterCount === 4, 'Step 5b expected parameterCount=4, got ' + enrichedRigSummary.parameterCount)
  assertCondition(enrichedRigSummary.expressionCount === 1, 'Step 5b expected expressionCount=1')
  assertCondition(enrichedRigSummary.hitAreaCount === 2, 'Step 5b expected hitAreaCount=2')
  assertCondition(enrichedRigSummary.cubismVersion === 4, 'Step 5b expected cubismVersion=4')
  assertCondition(
    Array.isArray(enrichedRigSummary.motionGroups) && enrichedRigSummary.motionGroups.includes('Wave'),
    'Step 5b expected motionGroups to include Wave'
  )

  await waitForLog((e) => e.event === 'live2d.cubism.core-ready', { sinceIndex: s5bIndex, label: 'enriched live2d.cubism.core-ready' })
  await waitForLog(
    (e) => e.event === 'pet.action.changed' && e.details && e.details.renderMode === 'live2d-cubism',
    { sinceIndex: s5bIndex, label: 'enriched live2d-cubism action' }
  )

  const wave0Index = recordedLogs.length
  petService.playAction({ actionId: 'wave', source: 'manual' })
  await waitForLog(
    (e) => e.event === 'pet.action.changed' && e.details && e.details.nextAction === 'wave',
    { sinceIndex: wave0Index, label: 'enriched wave motionIndex 0 action' }
  )
  await waitFrames(2)
  const inspectorWave0 = await petWindow.webContents.executeJavaScript('window.__smokeStageController && window.__smokeStageController.getInspectorState()')
  assertCondition(Boolean(inspectorWave0), 'Step 5b expected getInspectorState() in live2d-cubism mode')
  assertCondition(inspectorWave0.currentMotionIndex === 0, 'Step 5b expected Wave motionIndex=0, got ' + inspectorWave0.currentMotionIndex)
  assertCondition(inspectorWave0.motionGroups && inspectorWave0.motionGroups.Wave === 2, 'Step 5b expected 2 Wave motions')
  assertCondition(
    inspectorWave0.displayInfoLabels && inspectorWave0.displayInfoLabels.parameters && inspectorWave0.displayInfoLabels.parameters.ParamAngleX === 'Head Yaw',
    'Step 5b expected .cdi3.json DisplayInfo label for ParamAngleX'
  )
  assertCondition(
    Array.isArray(inspectorWave0.drawableUserData)
      && inspectorWave0.drawableUserData.length === 1
      && inspectorWave0.drawableUserData[0].id === 'HitAreaHead',
    'Step 5b expected .userdata3.json drawableUserData entry for HitAreaHead'
  )

  // Dispatch Wave motionIndex=1 with lookAt so 2D pendulum physics + Pose PartArmB crossfade + Model curves evaluate
  await petWindow.webContents.executeJavaScript(\`
    window.__smokeStageController.setLookAt(0.85, -0.35);
    window.__smokeStageController.setAction('Wave', { motionGroup: 'Wave', motionIndex: 1 });
  \`)
  await sleep(220)
  const step5bSample = await sampleStage({ artifactName: '05b-cubism-studio-enriched.png', checkGlPixels: true })
  assertCondition(step5bSample.nonEmptyPixels > 50, 'Step 5b expected nonEmptyPixels > 50, got ' + step5bSample.nonEmptyPixels)
  assertCondition(
    step5bSample.cubismStats && Math.abs(step5bSample.cubismStats.lastHairFront) > 0.001,
    'Step 5b expected 2D pendulum physics to drive ParamHairFront, got ' + (step5bSample.cubismStats && step5bSample.cubismStats.lastHairFront)
  )
  assertCondition(
    step5bSample.cubismStats && Array.isArray(step5bSample.cubismStats.lastPartOpacities) && step5bSample.cubismStats.lastPartOpacities[3] > 0.05,
    'Step 5b expected pose3 + InverseStepped PartOpacity to raise PartArmB opacity, got ' + JSON.stringify(step5bSample.cubismStats && step5bSample.cubismStats.lastPartOpacities)
  )
  const inspectorWave1 = await petWindow.webContents.executeJavaScript('window.__smokeStageController && window.__smokeStageController.getInspectorState()')
  assertCondition(inspectorWave1 && inspectorWave1.currentMotionIndex === 1, 'Step 5b expected Wave motionIndex=1, got ' + (inspectorWave1 && inspectorWave1.currentMotionIndex))

  // Right-click context menu -> PET_MENU_COMMAND { command: 'expression', expression: 'happy' }
  capturedMenuItems = null
  const menuLogIndex = recordedLogs.length
  const menuClickX = Math.max(1, Math.round(step5bSample.canvasRect.left + step5bSample.canvasRect.width * 0.5))
  const menuClickY = Math.max(1, Math.round(step5bSample.canvasRect.top + step5bSample.canvasRect.height * 0.5))
  petWindow.webContents.sendInputEvent({ type: 'mouseDown', x: menuClickX, y: menuClickY, button: 'right', clickCount: 1 })
  await sleep(40)
  petWindow.webContents.sendInputEvent({ type: 'mouseUp', x: menuClickX, y: menuClickY, button: 'right', clickCount: 1 })
  await waitForLog((e) => e.event === 'pet.menu.popup', { sinceIndex: menuLogIndex, label: 'pet.menu.popup' })
  assertCondition(Array.isArray(capturedMenuItems) && capturedMenuItems.length > 0, 'Step 5b expected context menu items from right-click')
  const expressionsMenu = capturedMenuItems.find((item) => item && item.id === 'expressions')
  assertCondition(Boolean(expressionsMenu && Array.isArray(expressionsMenu.submenu)), 'Step 5b expected expressions submenu in right-click menu')
  const happyMenuItem = expressionsMenu.submenu.find((item) => item && item.id === 'expression:happy')
  assertCondition(Boolean(happyMenuItem && typeof happyMenuItem.onSelect === 'function'), 'Step 5b expected expression:happy item in submenu')
  happyMenuItem.onSelect()
  const menuSelectedLog = await waitForLog(
    (e) => e.event === 'pet.menu.action.selected' && e.details && e.details.selectedAction === 'expression' && e.details.expression === 'happy',
    { sinceIndex: menuLogIndex, label: 'PET_MENU_COMMAND expression:happy' }
  )
  await waitFrames(2)
  const inspectorAfterMenu = await petWindow.webContents.executeJavaScript('window.__smokeStageController && window.__smokeStageController.getInspectorState()')
  assertCondition(
    inspectorAfterMenu && inspectorAfterMenu.currentExpression === 'happy',
    'Step 5b expected PET_MENU_COMMAND expression=happy to update currentExpression, got ' + (inspectorAfterMenu && inspectorAfterMenu.currentExpression)
  )

  // Wave 19: Cubism left-facing WebGL2 CW winding/culling check + real IPC.PET_PLAY_ACTION live preview bridge
  await petWindow.webContents.executeJavaScript(\`
    window.__smokeStageController && window.__smokeStageController.setFacing(-1, { immediate: true });
  \`)
  const step5bLeftSample = await sampleStage({ checkGlPixels: true })
  assertCondition(step5bLeftSample.glError === 0, 'Step 5b left-facing expected glError === 0, got ' + step5bLeftSample.glError)
  assertCondition(
    step5bLeftSample.nonEmptyPixels > 50 && step5bLeftSample.glColoredPixels > 50,
    'Step 5b left-facing expected visible WebGL2 pixels under CW winding flip, got ' + JSON.stringify(step5bLeftSample)
  )
  const inspector5bLeft = await petWindow.webContents.executeJavaScript('window.__smokeStageController && window.__smokeStageController.getInspectorState()')
  assertCondition(
    inspector5bLeft && inspector5bLeft.facing === -1 && inspector5bLeft.facingScale < 0,
    'Step 5b left-facing inspector expected facing=-1 facingScale<0, got ' + JSON.stringify(inspector5bLeft)
  )
  await petWindow.webContents.executeJavaScript(\`
    window.__smokeStageController && window.__smokeStageController.setFacing(1, { immediate: true });
  \`)
  await waitFrames(2)

  assertCondition(typeof playActionIpcHandler === 'function', 'Expected captured IPC.PET_PLAY_ACTION handler')
  const livePreviewResult = await playActionIpcHandler(null, {
    actionId: '',
    facing: -1,
    lookAt: { x: 0.5, y: -0.3 },
    physicsImpulse: { x: 20, y: -10 },
    runtimeOptions: { autonomousMicroLife: false }
  })
  assertCondition(livePreviewResult && livePreviewResult.ok === true, 'Expected IPC.PET_PLAY_ACTION live preview ok=true, got ' + JSON.stringify(livePreviewResult))
  await waitFrames(3)
  const livePreviewInspector = await petWindow.webContents.executeJavaScript('window.__smokeStageController && window.__smokeStageController.getInspectorState()')
  assertCondition(
    livePreviewInspector && livePreviewInspector.facing === -1,
    'Expected IPC.PET_PLAY_ACTION live preview facing=-1, got ' + (livePreviewInspector && livePreviewInspector.facing)
  )
  assertCondition(
    Math.abs(Number(livePreviewInspector.lookAtX) - 0.5) < 1e-6,
    'Expected IPC.PET_PLAY_ACTION live preview lookAtX=0.5, got ' + livePreviewInspector.lookAtX
  )
  assertCondition(
    Math.abs(Number(livePreviewInspector.lookAtY) - (-0.3)) < 1e-6,
    'Expected IPC.PET_PLAY_ACTION live preview lookAtY=-0.3, got ' + livePreviewInspector.lookAtY
  )
  assertCondition(
    livePreviewInspector.runtimeOptions && livePreviewInspector.runtimeOptions.autonomousMicroLife === false,
    'Expected IPC.PET_PLAY_ACTION live preview runtimeOptions.autonomousMicroLife=false, got ' + JSON.stringify(livePreviewInspector.runtimeOptions)
  )
  // Wave 20: Cubism debugOverlay toggle + IPC.PET_PLAY_ACTION dizzy, parameterOverrides, resetOverrides, debugOverlay round-trips
  await petWindow.webContents.executeJavaScript(\`
    window.__smokeStageController && window.__smokeStageController.setRuntimeOptions({ debugOverlay: true });
  \`)
  const step5bOverlayOnSample = await sampleStage({ checkGlPixels: true })
  const inspector5bOverlayOn = await petWindow.webContents.executeJavaScript('window.__smokeStageController && window.__smokeStageController.getInspectorState()')
  assertCondition(step5bOverlayOnSample.glError === 0, 'Step 5b debugOverlay=true expected glError === 0, got ' + step5bOverlayOnSample.glError)
  assertCondition(step5bOverlayOnSample.nonEmptyPixels > 50, 'Step 5b debugOverlay=true expected nonEmptyPixels > 50, got ' + step5bOverlayOnSample.nonEmptyPixels)
  assertCondition(
    Boolean(inspector5bOverlayOn && inspector5bOverlayOn.runtimeOptions && inspector5bOverlayOn.runtimeOptions.debugOverlay === true),
    'Step 5b expected inspector.runtimeOptions.debugOverlay=true, got ' + JSON.stringify(inspector5bOverlayOn && inspector5bOverlayOn.runtimeOptions)
  )
  await petWindow.webContents.executeJavaScript(\`
    window.__smokeStageController && window.__smokeStageController.setRuntimeOptions({ debugOverlay: false });
  \`)
  const step5bOverlayOffSample = await sampleStage({ checkGlPixels: true })
  const inspector5bOverlayOff = await petWindow.webContents.executeJavaScript('window.__smokeStageController && window.__smokeStageController.getInspectorState()')
  assertCondition(step5bOverlayOffSample.glError === 0, 'Step 5b debugOverlay=false expected glError === 0, got ' + step5bOverlayOffSample.glError)
  assertCondition(
    Boolean(inspector5bOverlayOff && inspector5bOverlayOff.runtimeOptions && inspector5bOverlayOff.runtimeOptions.debugOverlay === false),
    'Step 5b expected inspector.runtimeOptions.debugOverlay=false, got ' + JSON.stringify(inspector5bOverlayOff && inspector5bOverlayOff.runtimeOptions)
  )

  const dizzyPreviewResult = await playActionIpcHandler(null, {
    actionId: '',
    motionState: { dizzy: 1 },
    physicsImpulse: { x: 26, y: -6 }
  })
  assertCondition(dizzyPreviewResult && dizzyPreviewResult.ok === true, 'Expected IPC.PET_PLAY_ACTION dizzy ok=true, got ' + JSON.stringify(dizzyPreviewResult))
  await waitFrames(3)
  const dizzyPreviewSample = await sampleStage({ checkGlPixels: true })
  assertCondition(dizzyPreviewSample.glError === 0, 'Expected dizzy preview glError === 0, got ' + dizzyPreviewSample.glError)
  const dizzyInspector = await petWindow.webContents.executeJavaScript('window.__smokeStageController && window.__smokeStageController.getInspectorState()')
  assertCondition(
    Boolean(dizzyInspector && dizzyInspector.motionState && Number(dizzyInspector.motionState.dizzy) > 0),
    'Expected IPC.PET_PLAY_ACTION motionState.dizzy > 0, got ' + JSON.stringify(dizzyInspector && dizzyInspector.motionState)
  )

  const paramOverrideResult = await playActionIpcHandler(null, {
    actionId: '',
    parameterOverrides: { ParamAngleZ: 12 }
  })
  assertCondition(paramOverrideResult && paramOverrideResult.ok === true, 'Expected IPC.PET_PLAY_ACTION parameterOverrides ok=true, got ' + JSON.stringify(paramOverrideResult))
  await waitFrames(2)
  const paramOverrideInspector = await petWindow.webContents.executeJavaScript('window.__smokeStageController && window.__smokeStageController.getInspectorState()')
  assertCondition(
    Boolean(paramOverrideInspector && paramOverrideInspector.parameterOverrides && paramOverrideInspector.parameterOverrides.ParamAngleZ === 12),
    'Expected IPC.PET_PLAY_ACTION parameterOverrides.ParamAngleZ=12, got ' + JSON.stringify(paramOverrideInspector && paramOverrideInspector.parameterOverrides)
  )

  const resetOverridesResult = await playActionIpcHandler(null, {
    actionId: '',
    resetOverrides: true
  })
  assertCondition(resetOverridesResult && resetOverridesResult.ok === true, 'Expected IPC.PET_PLAY_ACTION resetOverrides ok=true, got ' + JSON.stringify(resetOverridesResult))
  await waitFrames(2)
  const resetOverridesInspector = await petWindow.webContents.executeJavaScript('window.__smokeStageController && window.__smokeStageController.getInspectorState()')
  assertCondition(
    Boolean(resetOverridesInspector && Object.keys(resetOverridesInspector.parameterOverrides || {}).length === 0),
    'Expected IPC.PET_PLAY_ACTION resetOverrides=true to clear parameterOverrides, got ' + JSON.stringify(resetOverridesInspector && resetOverridesInspector.parameterOverrides)
  )

  const ipcOverlayOnResult = await playActionIpcHandler(null, {
    actionId: '',
    runtimeOptions: { debugOverlay: true }
  })
  assertCondition(ipcOverlayOnResult && ipcOverlayOnResult.ok === true, 'Expected IPC.PET_PLAY_ACTION debugOverlay=true ok=true')
  const ipcOverlayOnSample = await sampleStage({ checkGlPixels: true })
  assertCondition(ipcOverlayOnSample.glError === 0, 'Expected IPC debugOverlay=true glError === 0, got ' + ipcOverlayOnSample.glError)
  const ipcOverlayOnInspector = await petWindow.webContents.executeJavaScript('window.__smokeStageController && window.__smokeStageController.getInspectorState()')
  assertCondition(
    Boolean(ipcOverlayOnInspector && ipcOverlayOnInspector.runtimeOptions && ipcOverlayOnInspector.runtimeOptions.debugOverlay === true),
    'Expected IPC.PET_PLAY_ACTION debugOverlay=true, got ' + JSON.stringify(ipcOverlayOnInspector && ipcOverlayOnInspector.runtimeOptions)
  )

  const ipcOverlayOffResult = await playActionIpcHandler(null, {
    actionId: '',
    runtimeOptions: { debugOverlay: false }
  })
  assertCondition(ipcOverlayOffResult && ipcOverlayOffResult.ok === true, 'Expected IPC.PET_PLAY_ACTION debugOverlay=false ok=true')
  const ipcOverlayOffSample = await sampleStage({ checkGlPixels: true })
  assertCondition(ipcOverlayOffSample.glError === 0, 'Expected IPC debugOverlay=false glError === 0, got ' + ipcOverlayOffSample.glError)
  const ipcOverlayOffInspector = await petWindow.webContents.executeJavaScript('window.__smokeStageController && window.__smokeStageController.getInspectorState()')
  assertCondition(
    Boolean(ipcOverlayOffInspector && ipcOverlayOffInspector.runtimeOptions && ipcOverlayOffInspector.runtimeOptions.debugOverlay === false),
    'Expected IPC.PET_PLAY_ACTION debugOverlay=false, got ' + JSON.stringify(ipcOverlayOffInspector && ipcOverlayOffInspector.runtimeOptions)
  )

  // Wave 21: IPC.PET_PLAY_ACTION simultaneous walking + overlayAction (waving / nod), clearOverlayAction, physicsTuning, and posture
  const overlayWalkWaveResult = await playActionIpcHandler(null, {
    actionId: '',
    motionState: { moving: true, velocityX: 140, velocityY: 0 },
    overlayAction: { actionId: 'waving', weight: 0.9, blendMode: 'override' }
  })
  assertCondition(overlayWalkWaveResult && overlayWalkWaveResult.ok === true, 'Expected IPC.PET_PLAY_ACTION walking+waving overlay ok=true')
  await waitFrames(3)
  const overlayWalkWaveSample = await sampleStage({ checkGlPixels: true })
  assertCondition(overlayWalkWaveSample.glError === 0, 'Expected walking+waving overlay glError === 0, got ' + overlayWalkWaveSample.glError)
  assertCondition(overlayWalkWaveSample.nonEmptyPixels > 50, 'Expected walking+waving overlay nonEmptyPixels > 50, got ' + overlayWalkWaveSample.nonEmptyPixels)
  const overlayWalkWaveInspector = await petWindow.webContents.executeJavaScript('window.__smokeStageController && window.__smokeStageController.getInspectorState()')
  assertCondition(
    Boolean(
      overlayWalkWaveInspector
      && overlayWalkWaveInspector.motionState
      && overlayWalkWaveInspector.motionState.moving === true
      && Array.isArray(overlayWalkWaveInspector.overlayActions)
      && overlayWalkWaveInspector.overlayActions.some((item) => item && item.actionId === 'waving')
    ),
    'Expected simultaneous walking + waving overlayAction in inspector, got ' + JSON.stringify(overlayWalkWaveInspector)
  )

  const overlayNodResult = await playActionIpcHandler(null, {
    actionId: '',
    overlayAction: { actionId: 'nod', weight: 0.85, blendMode: 'additive' }
  })
  assertCondition(overlayNodResult && overlayNodResult.ok === true, 'Expected IPC.PET_PLAY_ACTION nod overlay ok=true')
  await waitFrames(3)
  const overlayNodSample = await sampleStage({ checkGlPixels: true })
  assertCondition(overlayNodSample.glError === 0, 'Expected nod overlay glError === 0, got ' + overlayNodSample.glError)
  assertCondition(overlayNodSample.nonEmptyPixels > 50, 'Expected nod overlay nonEmptyPixels > 50, got ' + overlayNodSample.nonEmptyPixels)
  const overlayNodInspector = await petWindow.webContents.executeJavaScript('window.__smokeStageController && window.__smokeStageController.getInspectorState()')
  assertCondition(
    Boolean(
      overlayNodInspector
      && Array.isArray(overlayNodInspector.overlayActions)
      && overlayNodInspector.overlayActions.some((item) => item && item.actionId === 'nod' && item.blendMode === 'additive')
    ),
    'Expected additive nod overlayAction in inspector, got ' + JSON.stringify(overlayNodInspector && overlayNodInspector.overlayActions)
  )

  const clearOverlayResult = await playActionIpcHandler(null, {
    actionId: '',
    clearOverlayAction: true,
    motionState: { moving: false, velocityX: 0, velocityY: 0 }
  })
  assertCondition(clearOverlayResult && clearOverlayResult.ok === true, 'Expected IPC.PET_PLAY_ACTION clearOverlayAction ok=true')
  await waitFrames(2)
  const clearOverlayInspector = await petWindow.webContents.executeJavaScript('window.__smokeStageController && window.__smokeStageController.getInspectorState()')
  assertCondition(
    Boolean(
      clearOverlayInspector
      && Array.isArray(clearOverlayInspector.overlayActions)
      && clearOverlayInspector.overlayActions.length === 0
      && clearOverlayInspector.motionState
      && clearOverlayInspector.motionState.moving === false
    ),
    'Expected clearOverlayAction=true to clear overlayActions, got ' + JSON.stringify(clearOverlayInspector && clearOverlayInspector.overlayActions)
  )

  const physicsTuningResult = await playActionIpcHandler(null, {
    actionId: '',
    physicsTuning: { stiffnessScale: 1.5, dampingScale: 0.7, windStrength: 0.8 }
  })
  assertCondition(physicsTuningResult && physicsTuningResult.ok === true, 'Expected IPC.PET_PLAY_ACTION physicsTuning ok=true')
  await waitFrames(2)
  const physicsTuningSample = await sampleStage({ checkGlPixels: true })
  assertCondition(physicsTuningSample.glError === 0, 'Expected physicsTuning glError === 0, got ' + physicsTuningSample.glError)
  assertCondition(physicsTuningSample.nonEmptyPixels > 50, 'Expected physicsTuning nonEmptyPixels > 50, got ' + physicsTuningSample.nonEmptyPixels)
  const physicsTuningInspector = await petWindow.webContents.executeJavaScript('window.__smokeStageController && window.__smokeStageController.getInspectorState()')
  assertCondition(
    Boolean(
      physicsTuningInspector
      && physicsTuningInspector.physicsTuning
      && Math.abs(Number(physicsTuningInspector.physicsTuning.stiffnessScale) - 1.5) < 1e-6
      && Math.abs(Number(physicsTuningInspector.physicsTuning.dampingScale) - 0.7) < 1e-6
      && Math.abs(Number(physicsTuningInspector.physicsTuning.windStrength) - 0.8) < 1e-6
    ),
    'Expected inspector.physicsTuning to match applied scales, got ' + JSON.stringify(physicsTuningInspector && physicsTuningInspector.physicsTuning)
  )

  const physicsResetResult = await playActionIpcHandler(null, {
    actionId: '',
    physicsTuning: { reset: true }
  })
  assertCondition(physicsResetResult && physicsResetResult.ok === true, 'Expected IPC.PET_PLAY_ACTION physicsTuning reset ok=true')
  await waitFrames(2)
  const physicsResetInspector = await petWindow.webContents.executeJavaScript('window.__smokeStageController && window.__smokeStageController.getInspectorState()')
  assertCondition(
    Boolean(
      physicsResetInspector
      && physicsResetInspector.physicsTuning
      && physicsResetInspector.physicsTuning.stiffnessScale === 1
      && physicsResetInspector.physicsTuning.dampingScale === 1
      && physicsResetInspector.physicsTuning.windStrength === 0
    ),
    'Expected physicsTuning.reset=true to restore defaults, got ' + JSON.stringify(physicsResetInspector && physicsResetInspector.physicsTuning)
  )

  const postureSittingResult = await playActionIpcHandler(null, {
    actionId: '',
    motionState: { posture: 'sitting' }
  })
  assertCondition(postureSittingResult && postureSittingResult.ok === true, 'Expected IPC.PET_PLAY_ACTION posture=sitting ok=true')
  await waitFrames(3)
  const postureSittingSample = await sampleStage({ checkGlPixels: true })
  assertCondition(postureSittingSample.glError === 0, 'Expected posture=sitting glError === 0, got ' + postureSittingSample.glError)
  assertCondition(postureSittingSample.nonEmptyPixels > 50, 'Expected posture=sitting nonEmptyPixels > 50, got ' + postureSittingSample.nonEmptyPixels)
  const postureSittingInspector = await petWindow.webContents.executeJavaScript('window.__smokeStageController && window.__smokeStageController.getInspectorState()')
  assertCondition(
    Boolean(postureSittingInspector && postureSittingInspector.motionState && postureSittingInspector.motionState.posture === 'sitting'),
    'Expected inspector.motionState.posture=sitting, got ' + JSON.stringify(postureSittingInspector && postureSittingInspector.motionState)
  )

  const postureStandingResult = await playActionIpcHandler(null, {
    actionId: '',
    motionState: { posture: 'standing' }
  })
  assertCondition(postureStandingResult && postureStandingResult.ok === true, 'Expected IPC.PET_PLAY_ACTION posture=standing ok=true')
  await waitFrames(2)
  const postureStandingInspector = await petWindow.webContents.executeJavaScript('window.__smokeStageController && window.__smokeStageController.getInspectorState()')
  assertCondition(
    Boolean(postureStandingInspector && postureStandingInspector.motionState && postureStandingInspector.motionState.posture === 'standing'),
    'Expected inspector.motionState.posture=standing, got ' + JSON.stringify(postureStandingInspector && postureStandingInspector.motionState)
  )
  assertCondition(
    Array.isArray(postureStandingInspector.parameters) && postureStandingInspector.parameters.length > 0,
    'Expected Cubism getInspectorState().parameters.length > 0'
  )

  // Wave 22: diagonal gaze, speechTest (text + vowel), and passive desktop-gaze-tracker on live2d-cubism
  const cubismDiag1 = await playActionIpcHandler(null, { actionId: '', lookAt: { x: -1, y: 1 } })
  assertCondition(cubismDiag1 && cubismDiag1.ok === true, 'Expected Cubism diagonal gaze (-1, 1) ok=true')
  await waitFrames(3)
  const cubismDiag1Sample = await sampleStage({ checkGlPixels: true })
  assertCondition(cubismDiag1Sample.glError === 0 && cubismDiag1Sample.nonEmptyPixels > 50, 'Expected Cubism diagonal gaze (-1, 1) glError=0 and visible pixels')

  const cubismDiag2 = await playActionIpcHandler(null, { actionId: '', lookAt: { x: 1, y: -1 } })
  assertCondition(cubismDiag2 && cubismDiag2.ok === true, 'Expected Cubism diagonal gaze (1, -1) ok=true')
  await waitFrames(3)
  const cubismDiag2Sample = await sampleStage({ checkGlPixels: true })
  assertCondition(cubismDiag2Sample.glError === 0 && cubismDiag2Sample.nonEmptyPixels > 50, 'Expected Cubism diagonal gaze (1, -1) glError=0 and visible pixels')

  const cubismSpeechTextRes = await playActionIpcHandler(null, {
    actionId: '',
    speechTest: { text: '你好呀！今天也要元气满满哦～', durationMs: 1800 }
  })
  assertCondition(cubismSpeechTextRes && cubismSpeechTextRes.ok === true, 'Expected Cubism speechTest text ok=true')
  await waitFrames(3)
  const cubismSpeechTextSample = await sampleStage({ checkGlPixels: true })
  assertCondition(cubismSpeechTextSample.glError === 0, 'Expected Cubism speechTest text glError=0')

  const cubismSpeechVowelRes = await playActionIpcHandler(null, {
    actionId: '',
    speechTest: { vowel: 'i', level: 0.9, durationMs: 900 }
  })
  assertCondition(cubismSpeechVowelRes && cubismSpeechVowelRes.ok === true, 'Expected Cubism speechTest vowel ok=true')
  await waitFrames(2)
  const cubismVowelInspector = await petWindow.webContents.executeJavaScript('window.__smokeStageController && window.__smokeStageController.getInspectorState()')
  assertCondition(cubismVowelInspector && Number(cubismVowelInspector.lipSync) > 0, 'Expected Cubism lipSync > 0 after speechTest vowel')

  await petWindow.webContents.executeJavaScript(\`
    (function () {
      var petEl = document.getElementById('pet');
      if (petEl) petEl.dispatchEvent(new PointerEvent('pointerleave', { bubbles: false }));
    })()
  \`)
  petWindow.webContents.send(IPC.PET_PLAY_ACTION, {
    actionId: '',
    lookAt: { x: 0.65, y: 0.45 },
    source: 'desktop-gaze-tracker'
  })
  await waitFrames(2)
  const cubismPassiveGazeInspector = await petWindow.webContents.executeJavaScript('window.__smokeStageController && window.__smokeStageController.getInspectorState()')
  assertCondition(
    cubismPassiveGazeInspector && Math.abs(Number(cubismPassiveGazeInspector.lookAtX) - 0.65) < 1e-6 && Math.abs(Number(cubismPassiveGazeInspector.lookAtY) - 0.45) < 1e-6,
    'Expected passive desktop-gaze-tracker lookAt=(0.65, 0.45) on Cubism, got ' + JSON.stringify(cubismPassiveGazeInspector && { lookAtX: cubismPassiveGazeInspector.lookAtX, lookAtY: cubismPassiveGazeInspector.lookAtY })
  )

  // Wave 23: camera framing + hitTest alignment, posePart switch, partOpacityOverrides, expressionIntensity, and hitAreaTest on live2d-cubism
  const cubismCamRes = await playActionIpcHandler(null, {
    actionId: '',
    camera: { zoom: 1.4, offsetX: 0.15, offsetY: -0.1 }
  })
  assertCondition(cubismCamRes && cubismCamRes.ok === true, 'Expected Cubism camera framing ok=true')
  await waitFrames(3)
  const cubismCamSample = await sampleStage({ checkGlPixels: true })
  assertCondition(cubismCamSample.glError === 0 && cubismCamSample.nonEmptyPixels > 50, 'Expected Cubism camera framing glError=0 and visible pixels')
  const cubismCamInspector = await petWindow.webContents.executeJavaScript('window.__smokeStageController && window.__smokeStageController.getInspectorState()')
  assertCondition(
    cubismCamInspector
      && cubismCamInspector.camera
      && Math.abs(Number(cubismCamInspector.camera.zoom) - 1.4) < 1e-6
      && Math.abs(Number(cubismCamInspector.camera.offsetX) - 0.15) < 1e-6
      && Math.abs(Number(cubismCamInspector.camera.offsetY) - (-0.1)) < 1e-6,
    'Expected Cubism inspector camera match, got ' + JSON.stringify(cubismCamInspector && cubismCamInspector.camera)
  )

  const cubismCamResetRes = await playActionIpcHandler(null, { actionId: '', camera: { reset: true } })
  assertCondition(cubismCamResetRes && cubismCamResetRes.ok === true, 'Expected Cubism camera reset ok=true')
  await waitFrames(2)
  const cubismCamResetInsp = await petWindow.webContents.executeJavaScript('window.__smokeStageController && window.__smokeStageController.getInspectorState()')
  assertCondition(
    cubismCamResetInsp && cubismCamResetInsp.camera && cubismCamResetInsp.camera.zoom === 1 && cubismCamResetInsp.camera.offsetX === 0 && cubismCamResetInsp.camera.offsetY === 0,
    'Expected Cubism camera reset to defaults'
  )

  const cubismAutoPortraitRes = await playActionIpcHandler(null, { actionId: '', camera: { autoFrame: 'portrait' } })
  assertCondition(cubismAutoPortraitRes && cubismAutoPortraitRes.ok === true, 'Expected Cubism autoFrame portrait ok=true')
  await waitFrames(2)
  const cubismAutoPortraitInsp = await petWindow.webContents.executeJavaScript('window.__smokeStageController && window.__smokeStageController.getInspectorState()')
  assertCondition(
    cubismAutoPortraitInsp && cubismAutoPortraitInsp.camera && cubismAutoPortraitInsp.camera.zoom >= 0.5 && cubismAutoPortraitInsp.camera.zoom <= 2.5,
    'Expected Cubism autoFrame portrait zoom in bounds'
  )
  await playActionIpcHandler(null, { actionId: '', camera: { autoFrame: 'full' } })
  await waitFrames(2)
  await playActionIpcHandler(null, { actionId: '', camera: { reset: true } })
  await waitFrames(2)

  const cubismPoseRes = await playActionIpcHandler(null, { actionId: '', posePart: 'PartArmB' })
  assertCondition(cubismPoseRes && cubismPoseRes.ok === true, 'Expected Cubism posePart=PartArmB ok=true')
  await waitFrames(18)
  const cubismPoseInsp = await petWindow.webContents.executeJavaScript('window.__smokeStageController && window.__smokeStageController.getInspectorState()')
  assertCondition(
    cubismPoseInsp && Array.isArray(cubismPoseInsp.poseGroups) && cubismPoseInsp.poseGroups[0] && cubismPoseInsp.poseGroups[0].activePartId === 'PartArmB',
    'Expected Cubism poseGroups[0].activePartId=PartArmB, got ' + JSON.stringify(cubismPoseInsp && cubismPoseInsp.poseGroups)
  )

  const cubismOpacityRes = await playActionIpcHandler(null, {
    actionId: '',
    partOpacityOverrides: { PartArmB: 0.3 },
    expressionIntensity: 0.5
  })
  assertCondition(cubismOpacityRes && cubismOpacityRes.ok === true, 'Expected Cubism partOpacityOverrides + expressionIntensity ok=true')
  await waitFrames(2)
  const cubismOpacityInsp = await petWindow.webContents.executeJavaScript('window.__smokeStageController && window.__smokeStageController.getInspectorState()')
  assertCondition(
    cubismOpacityInsp && cubismOpacityInsp.partOpacityOverrides && Math.abs(Number(cubismOpacityInsp.partOpacityOverrides.PartArmB) - 0.3) < 1e-6 && Math.abs(Number(cubismOpacityInsp.expressionIntensity) - 0.5) < 1e-6,
    'Expected Cubism partOpacityOverrides.PartArmB=0.3 and expressionIntensity=0.5'
  )

  const cubismOpacityResetRes = await playActionIpcHandler(null, {
    actionId: '',
    resetPartOpacities: true,
    expressionIntensity: 1
  })
  assertCondition(cubismOpacityResetRes && cubismOpacityResetRes.ok === true, 'Expected Cubism resetPartOpacities ok=true')

  const hitAreaLogStart = recordedLogs.length
  const cubismHitAreaRes = await playActionIpcHandler(null, { actionId: '', hitAreaTest: 'Head' })
  assertCondition(cubismHitAreaRes && cubismHitAreaRes.ok === true, 'Expected Cubism hitAreaTest=Head ok=true')
  const cubismHitAreaLog = await waitForLog(
    (e) => e.event === 'pet.hitarea.clicked' && e.details && String(e.details.areaId || '').toLowerCase() === 'head',
    { sinceIndex: hitAreaLogStart, label: 'Cubism hitAreaTest Head log' }
  )
  assertCondition(
    Boolean(cubismHitAreaLog && cubismHitAreaLog.details && cubismHitAreaLog.details.userData === 'head-meta'),
    'Step 5b Wave 27 expected pet.hitarea.clicked log userData === head-meta, got ' + JSON.stringify(cubismHitAreaLog && cubismHitAreaLog.details)
  )

  // Wave 25: MotionPriority (FORCE -> reject IDLE -> queue NORMAL#1 -> reset FORCE Idle), soundEnabled toggle, Ctrl+Wheel zoom
  const wave25PriorityCheck = await petWindow.webContents.executeJavaScript(\`
    (function () {
      var ctrl = window.__smokeStageController;
      if (!ctrl) return null;
      var forceWave = ctrl.setAction('Wave', { motionGroup: 'Wave', motionIndex: 0, priority: 3 });
      var rejectIdle = ctrl.setAction('Idle', { motionGroup: 'Idle', priority: 1 });
      var queueWave1 = ctrl.setAction('Wave', { motionGroup: 'Wave', motionIndex: 1, priority: 2, queueIfBusy: true });
      var queuedInsp = ctrl.getInspectorState();
      var resetIdle = ctrl.setAction('Idle', { motionGroup: 'Idle', priority: 3 });
      var resetInsp = ctrl.getInspectorState();
      return {
        forceWave: forceWave,
        rejectIdle: rejectIdle,
        queueWave1: queueWave1,
        hasPendingWhileBusy: Boolean(queuedInsp && queuedInsp.hasPendingMotion),
        resetIdle: resetIdle,
        hasPendingAfterReset: Boolean(resetInsp && resetInsp.hasPendingMotion)
      };
    })()
  \`)
  assertCondition(
    Boolean(
      wave25PriorityCheck
      && wave25PriorityCheck.forceWave === true
      && wave25PriorityCheck.rejectIdle === false
      && wave25PriorityCheck.queueWave1 === false
      && wave25PriorityCheck.hasPendingWhileBusy === true
      && wave25PriorityCheck.resetIdle === true
      && wave25PriorityCheck.hasPendingAfterReset === false
    ),
    'Step 5b Wave 25 MotionPriority check failed: ' + JSON.stringify(wave25PriorityCheck)
  )

  const soundOffRes = await playActionIpcHandler(null, { actionId: '', runtimeOptions: { soundEnabled: false } })
  assertCondition(soundOffRes && soundOffRes.ok === true, 'Step 5b expected soundEnabled=false ok=true')
  await waitFrames(2)
  const soundOffInsp = await petWindow.webContents.executeJavaScript('window.__smokeStageController && window.__smokeStageController.getInspectorState()')
  assertCondition(
    Boolean(soundOffInsp && soundOffInsp.runtimeOptions && soundOffInsp.runtimeOptions.soundEnabled === false),
    'Step 5b expected inspector.runtimeOptions.soundEnabled=false'
  )
  const soundOnRes = await playActionIpcHandler(null, { actionId: '', runtimeOptions: { soundEnabled: true } })
  assertCondition(soundOnRes && soundOnRes.ok === true, 'Step 5b expected soundEnabled=true ok=true')
  await waitFrames(2)
  const soundOnInsp = await petWindow.webContents.executeJavaScript('window.__smokeStageController && window.__smokeStageController.getInspectorState()')
  assertCondition(
    Boolean(soundOnInsp && soundOnInsp.runtimeOptions && soundOnInsp.runtimeOptions.soundEnabled === true),
    'Step 5b expected inspector.runtimeOptions.soundEnabled=true'
  )

  const wheelZoomCheck = await petWindow.webContents.executeJavaScript(\`
    (function () {
      var petEl = document.getElementById('pet');
      var ctrl = window.__smokeStageController;
      if (!petEl || !ctrl) return null;
      ctrl.resetCamera();
      petEl.dispatchEvent(new WheelEvent('wheel', { deltaY: -120, ctrlKey: true, bubbles: true, cancelable: true }));
      var zoomed = ctrl.getInspectorState().camera.zoom;
      ctrl.resetCamera();
      var reset = ctrl.getInspectorState().camera.zoom;
      return { zoomed: zoomed, reset: reset };
    })()
  \`)
  assertCondition(
    Boolean(wheelZoomCheck && wheelZoomCheck.zoomed > 1 && Math.abs(wheelZoomCheck.reset - 1) < 1e-6),
    'Step 5b Wave 25 Ctrl+Wheel zoom check failed: ' + JSON.stringify(wheelZoomCheck)
  )

  // Wave 26: motionGroup/motionIndex dispatch, soundVolume, Cubism hitTest/triggerHitArea userData, and poses/camera context submenus
  const w26MotionRes = await playActionIpcHandler(null, { actionId: '', motionGroup: 'Wave', motionIndex: 1 })
  assertCondition(w26MotionRes && w26MotionRes.ok === true, 'Step 5b Wave 26 motionGroup=Wave#1 ok=true')
  await waitFrames(2)
  const w26MotionInsp = await petWindow.webContents.executeJavaScript('window.__smokeStageController && window.__smokeStageController.getInspectorState()')
  assertCondition(
    Boolean(w26MotionInsp && w26MotionInsp.currentMotionIndex === 1),
    'Step 5b Wave 26 expected currentMotionIndex=1, got ' + JSON.stringify(w26MotionInsp && w26MotionInsp.currentMotionIndex)
  )

  const w26VolRes = await playActionIpcHandler(null, { actionId: '', soundVolume: 0.4 })
  assertCondition(w26VolRes && w26VolRes.ok === true, 'Step 5b Wave 26 soundVolume=0.4 ok=true')
  await waitFrames(2)
  const w26VolInsp = await petWindow.webContents.executeJavaScript('window.__smokeStageController && window.__smokeStageController.getInspectorState()')
  assertCondition(
    Boolean(w26VolInsp && Math.abs(Number(w26VolInsp.soundVolume) - 0.4) < 1e-3),
    'Step 5b Wave 26 expected inspector.soundVolume=0.4, got ' + JSON.stringify(w26VolInsp && w26VolInsp.soundVolume)
  )
  await playActionIpcHandler(null, { actionId: '', soundVolume: 0.85 })

  const w26UserDataHit = await petWindow.webContents.executeJavaScript("window.__smokeStageController && window.__smokeStageController.triggerHitArea('Head', { notify: false })")
  assertCondition(
    Boolean(w26UserDataHit && w26UserDataHit.hit === true && w26UserDataHit.userData === 'head-meta'),
    'Step 5b Wave 26 expected triggerHitArea(Head).userData === head-meta, got ' + JSON.stringify(w26UserDataHit)
  )

  const posesSubmenu = Array.isArray(capturedMenuItems) ? capturedMenuItems.find((item) => item && item.id === 'poses') : null
  const cameraSubmenu = Array.isArray(capturedMenuItems) ? capturedMenuItems.find((item) => item && item.id === 'camera') : null
  assertCondition(Boolean(posesSubmenu && Array.isArray(posesSubmenu.submenu) && posesSubmenu.submenu.length >= 2), 'Step 5b Wave 26 expected poses submenu in right-click menu')
  assertCondition(Boolean(cameraSubmenu && Array.isArray(cameraSubmenu.submenu) && cameraSubmenu.submenu.length === 3), 'Step 5b Wave 26 expected camera submenu in right-click menu')
  const portraitMenuItem = cameraSubmenu.submenu.find((item) => item && item.id === 'camera:portrait')
  const resetMenuItem = cameraSubmenu.submenu.find((item) => item && item.id === 'camera:reset')
  assertCondition(Boolean(portraitMenuItem && resetMenuItem), 'Step 5b Wave 26 expected camera:portrait & camera:reset items')
  portraitMenuItem.onSelect()
  await waitFrames(2)
  const w26CamPortraitInsp = await petWindow.webContents.executeJavaScript('window.__smokeStageController && window.__smokeStageController.getInspectorState()')
  assertCondition(
    Boolean(w26CamPortraitInsp && w26CamPortraitInsp.camera && w26CamPortraitInsp.camera.zoom >= 0.5 && w26CamPortraitInsp.camera.zoom <= 2.5),
    'Step 5b Wave 26 expected camera:portrait zoom in bounds'
  )
  resetMenuItem.onSelect()
  await waitFrames(2)
  const w26CamResetInsp = await petWindow.webContents.executeJavaScript('window.__smokeStageController && window.__smokeStageController.getInspectorState()')
  assertCondition(
    Boolean(w26CamResetInsp && w26CamResetInsp.camera && Math.abs(Number(w26CamResetInsp.camera.zoom) - 1) < 1e-6),
    'Step 5b Wave 26 expected camera:reset zoom === 1'
  )

  // Wave 27: playback transport (timeScale, paused, seekMotionMs, resume)
  const w27ScaleRes = await playActionIpcHandler(null, { actionId: '', timeScale: 0.5 })
  assertCondition(w27ScaleRes && w27ScaleRes.ok === true, 'Step 5b Wave 27 timeScale=0.5 ok=true')
  await waitFrames(2)
  const w27ScaleInsp = await petWindow.webContents.executeJavaScript('window.__smokeStageController && window.__smokeStageController.getInspectorState()')
  assertCondition(
    Boolean(w27ScaleInsp && Math.abs(Number(w27ScaleInsp.timeScale) - 0.5) < 1e-3),
    'Step 5b Wave 27 expected inspector.timeScale=0.5'
  )
  const w27PauseRes = await playActionIpcHandler(null, { actionId: '', paused: true })
  assertCondition(w27PauseRes && w27PauseRes.ok === true, 'Step 5b Wave 27 paused=true ok=true')
  await waitFrames(2)
  const w27PauseInsp = await petWindow.webContents.executeJavaScript('window.__smokeStageController && window.__smokeStageController.getInspectorState()')
  assertCondition(Boolean(w27PauseInsp && w27PauseInsp.paused === true), 'Step 5b Wave 27 expected inspector.paused=true')
  const w27SeekRes = await playActionIpcHandler(null, { actionId: '', seekMotionMs: 250 })
  assertCondition(w27SeekRes && w27SeekRes.ok === true, 'Step 5b Wave 27 seekMotionMs=250 ok=true')
  await waitFrames(2)
  const w27SeekInsp = await petWindow.webContents.executeJavaScript('window.__smokeStageController && window.__smokeStageController.getInspectorState()')
  assertCondition(
    Boolean(w27SeekInsp && Math.abs(Number(w27SeekInsp.motionElapsedMs) - 250) < 1e-3),
    'Step 5b Wave 27 expected motionElapsedMs=250 while paused, got ' + JSON.stringify(w27SeekInsp && w27SeekInsp.motionElapsedMs)
  )
  const w27ResumeRes = await playActionIpcHandler(null, { actionId: '', paused: false, timeScale: 1 })
  assertCondition(w27ResumeRes && w27ResumeRes.ok === true, 'Step 5b Wave 27 resume ok=true')
  await waitFrames(2)

  // Wave 28: global stageTint (opacity, multiplyColor, screenColor) & reset
  const w28TintRes = await playActionIpcHandler(null, {
    actionId: '',
    stageTint: { opacity: 0.72, multiplyColor: [0.82, 0.88, 1], screenColor: [0.04, 0.04, 0.08] }
  })
  assertCondition(w28TintRes && w28TintRes.ok === true, 'Step 5b Wave 28 stageTint apply ok=true')
  await waitFrames(2)
  const w28TintInsp = await petWindow.webContents.executeJavaScript('window.__smokeStageController && window.__smokeStageController.getInspectorState()')
  assertCondition(
    Boolean(
      w28TintInsp
      && w28TintInsp.stageTint
      && Math.abs(Number(w28TintInsp.stageTint.opacity) - 0.72) < 1e-3
      && Math.abs(Number(w28TintInsp.stageTint.multiplyColor[0]) - 0.82) < 1e-3
      && Math.abs(Number(w28TintInsp.stageTint.multiplyColor[1]) - 0.88) < 1e-3
      && Math.abs(Number(w28TintInsp.stageTint.multiplyColor[2]) - 1) < 1e-3
    ),
    'Step 5b Wave 28 expected inspector.stageTint applied, got ' + JSON.stringify(w28TintInsp && w28TintInsp.stageTint)
  )
  const w28TintSample = await sampleStage({ checkGlPixels: true })
  assertCondition(w28TintSample.glError === 0 && w28TintSample.nonEmptyPixels > 50, 'Step 5b Wave 28 expected glError=0 & nonEmptyPixels > 50')
  const w28TintResetRes = await playActionIpcHandler(null, { actionId: '', stageTint: { reset: true } })
  assertCondition(w28TintResetRes && w28TintResetRes.ok === true, 'Step 5b Wave 28 stageTint reset ok=true')
  await waitFrames(2)
  const w28TintResetInsp = await petWindow.webContents.executeJavaScript('window.__smokeStageController && window.__smokeStageController.getInspectorState()')
  assertCondition(
    Boolean(w28TintResetInsp && w28TintResetInsp.stageTint && Math.abs(Number(w28TintResetInsp.stageTint.opacity) - 1) < 1e-3),
    'Step 5b Wave 28 expected inspector.stageTint.opacity === 1 after reset'
  )

  const livePreviewReset = await playActionIpcHandler(null, {
    actionId: '',
    facing: 1,
    lookAt: { x: 0, y: 0 },
    clearOverlayAction: true,
    physicsTuning: { reset: true },
    motionState: { dizzy: 0, moving: false, posture: 'standing' },
    runtimeOptions: { autonomousMicroLife: true, debugOverlay: false }
  })
  assertCondition(livePreviewReset && livePreviewReset.ok === true, 'Expected live preview reset IPC handler ok=true')
  await waitFrames(2)

  // 6a. Round-trip back to live2d-open-mascot (shared WebGL2 texture orientation, parameter overrides & inspector)
  const s6OpenIndex = recordedLogs.length
  await petPackService.setActivePack(openPack.packId)
  reloadAndSendAnimations(getPetWindow, petService)
  await waitForLog((e) => e.event === 'rig.stage.loaded', { sinceIndex: s6OpenIndex, label: 'round-trip live2d-open rig.stage.loaded' })
  await waitForLog(
    (e) => e.event === 'pet.action.changed' && e.details && e.details.renderMode === 'live2d-open',
    { sinceIndex: s6OpenIndex, label: 'round-trip live2d-open action' }
  )
  const openInspectorBefore = await petWindow.webContents.executeJavaScript(\`
    (function () {
      var ctrl = window.__smokeStageController;
      if (!ctrl) return null;
      ctrl.setParameterOverride('ParamAngleX', 22.5);
      ctrl.setParameterOverride('ParamMouthOpenY', 0.85);
      return ctrl.getInspectorState();
    })()
  \`)
  assertCondition(Boolean(openInspectorBefore), 'Step 6a expected live2d-open getInspectorState()')
  assertCondition(openInspectorBefore.rigType === 'live2d-open', 'Step 6a expected rigType=live2d-open, got ' + openInspectorBefore.rigType)
  assertCondition(
    openInspectorBefore.parameterOverrides && openInspectorBefore.parameterOverrides.ParamAngleX === 22.5 && openInspectorBefore.parameterOverrides.ParamMouthOpenY === 0.85,
    'Step 6a expected setParameterOverride values in getInspectorState(), got ' + JSON.stringify(openInspectorBefore.parameterOverrides)
  )
  assertCondition(
    Array.isArray(openInspectorBefore.parameterIds) && openInspectorBefore.parameterIds.includes('ParamAngleX'),
    'Step 6a expected parameterIds to include ParamAngleX'
  )

  const step6OpenSample = await sampleStage({
    artifactName: '06-roundtrip-live2d-open.png',
    checkGlPixels: true,
    checkUnpackFlipY: true
  })
  assertCondition(step6OpenSample.glType === 'webgl2', 'Step 6a expected glType webgl2')
  assertCondition(step6OpenSample.unpackFlipY === false, 'Step 6a expected UNPACK_FLIP_Y_WEBGL === false post-Cubism, got ' + step6OpenSample.unpackFlipY)
  assertCondition(step6OpenSample.nonEmptyPixels > 50, 'Step 6a expected nonEmptyPixels > 50, got ' + step6OpenSample.nonEmptyPixels)

  const openInspectorCleared = await petWindow.webContents.executeJavaScript(\`
    (function () {
      var ctrl = window.__smokeStageController;
      if (!ctrl) return null;
      ctrl.clearParameterOverrides();
      return ctrl.getInspectorState();
    })()
  \`)
  assertCondition(
    openInspectorCleared && Object.keys(openInspectorCleared.parameterOverrides || {}).length === 0,
    'Step 6a expected clearParameterOverrides() to clear parameterOverrides'
  )
  assertCondition(
    Array.isArray(openInspectorBefore.parameters) && openInspectorBefore.parameters.length > 0,
    'Step 6a expected live2d-open getInspectorState().parameters.length > 0'
  )

  // Wave 22: diagonal gaze and speechTest (text + vowel) on live2d-open
  const openDiag1 = await playActionIpcHandler(null, { actionId: '', lookAt: { x: -1, y: 1 } })
  assertCondition(openDiag1 && openDiag1.ok === true, 'Step 6a expected live2d-open diagonal gaze (-1, 1) ok=true')
  await waitFrames(3)
  const openDiag1Sample = await sampleStage({ checkGlPixels: true })
  assertCondition(openDiag1Sample.glError === 0 && openDiag1Sample.nonEmptyPixels > 50, 'Step 6a expected live2d-open diagonal gaze (-1, 1) glError=0')

  const openDiag2 = await playActionIpcHandler(null, { actionId: '', lookAt: { x: 1, y: -1 } })
  assertCondition(openDiag2 && openDiag2.ok === true, 'Step 6a expected live2d-open diagonal gaze (1, -1) ok=true')
  await waitFrames(3)
  const openDiag2Sample = await sampleStage({ checkGlPixels: true })
  assertCondition(openDiag2Sample.glError === 0 && openDiag2Sample.nonEmptyPixels > 50, 'Step 6a expected live2d-open diagonal gaze (1, -1) glError=0')

  const openSpeechTextRes = await playActionIpcHandler(null, {
    actionId: '',
    speechTest: { text: '你好呀！今天也要元气满满哦～', durationMs: 1800 }
  })
  assertCondition(openSpeechTextRes && openSpeechTextRes.ok === true, 'Step 6a expected live2d-open speechTest text ok=true')
  await waitFrames(3)
  const openSpeechTextSample = await sampleStage({ checkGlPixels: true })
  assertCondition(openSpeechTextSample.glError === 0, 'Step 6a expected live2d-open speechTest text glError=0')

  const openSpeechVowelRes = await playActionIpcHandler(null, {
    actionId: '',
    speechTest: { vowel: 'i', level: 0.9, durationMs: 900 }
  })
  assertCondition(openSpeechVowelRes && openSpeechVowelRes.ok === true, 'Step 6a expected live2d-open speechTest vowel ok=true')
  await waitFrames(2)
  const openVowelSample = await sampleStage({ checkGlPixels: true })
  assertCondition(openVowelSample.glError === 0, 'Step 6a expected live2d-open speechTest vowel glError=0')

  // Wave 24: autoFrame portrait/full/reset + stagePreset hydration on live2d-open-mascot
  await playActionIpcHandler(null, { actionId: '', camera: { autoFrame: 'portrait' } })
  await waitFrames(2)
  const openAutoPortraitInsp = await petWindow.webContents.executeJavaScript('window.__smokeStageController && window.__smokeStageController.getInspectorState()')
  assertCondition(
    openAutoPortraitInsp && openAutoPortraitInsp.camera && openAutoPortraitInsp.camera.zoom >= 0.5 && openAutoPortraitInsp.camera.zoom <= 2.5,
    'Step 6a expected live2d-open autoFrame portrait zoom in bounds'
  )
  await playActionIpcHandler(null, { actionId: '', camera: { autoFrame: 'full' } })
  await waitFrames(2)
  await playActionIpcHandler(null, { actionId: '', camera: { reset: true } })
  await waitFrames(2)

  const prevLive2dSettings = settingsService.get()
  const presetIndex = recordedLogs.length
  settingsService.save({
    ...prevLive2dSettings,
    live2d: {
      ...(prevLive2dSettings.live2d || {}),
      packPresets: {
        [openPack.packId]: {
          camera: { zoom: 1.35, offsetX: 0.1, offsetY: -0.05 },
          facing: -1,
          expressionIntensity: 0.65,
          stageTint: { opacity: 0.8, multiplyColor: [1, 0.9, 0.85] }
        }
      }
    }
  })
  reloadAndSendAnimations(getPetWindow, petService)
  await waitForLog((e) => e.event === 'rig.stage.loaded', { sinceIndex: presetIndex, label: 'wave24 stagePreset rig.stage.loaded' })
  await waitFrames(2)
  const presetInsp = await petWindow.webContents.executeJavaScript('window.__smokeStageController && window.__smokeStageController.getInspectorState()')
  assertCondition(
    presetInsp
      && presetInsp.camera
      && Math.abs(Number(presetInsp.camera.zoom) - 1.35) < 1e-3
      && presetInsp.facing === -1
      && Math.abs(Number(presetInsp.expressionIntensity) - 0.65) < 1e-3
      && presetInsp.stageTint
      && Math.abs(Number(presetInsp.stageTint.opacity) - 0.8) < 1e-3
      && Math.abs(Number(presetInsp.stageTint.multiplyColor[0]) - 1) < 1e-3
      && Math.abs(Number(presetInsp.stageTint.multiplyColor[1]) - 0.9) < 1e-3
      && Math.abs(Number(presetInsp.stageTint.multiplyColor[2]) - 0.85) < 1e-3,
    'Step 6a expected stagePreset hydration on live2d-open-mascot, got ' + JSON.stringify(presetInsp && { camera: presetInsp.camera, facing: presetInsp.facing, expressionIntensity: presetInsp.expressionIntensity, stageTint: presetInsp.stageTint })
  )
  settingsService.save({
    ...settingsService.get(),
    live2d: { ...(prevLive2dSettings.live2d || {}), packPresets: {} }
  })

  // 6a2. live2d-open-complex-vtuber (26 parts, 18 bones, 2D XY deformers, clipping + inverted mask, 4 physics chains, poses, skins)
  const s6ComplexIndex = recordedLogs.length
  const complexOpenPack = await importAndActivateFixture('live2d-open-complex-vtuber')
  await waitForLog((e) => e.event === 'rig.stage.loaded', { sinceIndex: s6ComplexIndex, label: 'live2d-open-complex-vtuber rig.stage.loaded' })
  await waitForLog(
    (e) => e.event === 'pet.action.changed' && e.details && e.details.renderMode === 'live2d-open',
    { sinceIndex: s6ComplexIndex, label: 'live2d-open-complex-vtuber action' }
  )
  await petWindow.webContents.executeJavaScript(\`
    (function () {
      var ctrl = window.__smokeStageController;
      if (!ctrl) return false;
      ctrl.setPosePart('arm_r_wand', 'arm-pose');
      ctrl.setSkin('midnight-idol');
      ctrl.setOverlayAction('nod', { weight: 0.75 });
      return true;
    })()
  \`)
  await waitFrames(3)
  const complexOpenSample = await sampleStage({ checkGlPixels: true })
  assertCondition(complexOpenSample.glType === 'webgl2', 'Step 6a2 expected glType webgl2')
  assertCondition(complexOpenSample.glError === 0, 'Step 6a2 expected glError === 0, got ' + complexOpenSample.glError)
  assertCondition(complexOpenSample.nonEmptyPixels > 200, 'Step 6a2 expected nonEmptyPixels > 200, got ' + complexOpenSample.nonEmptyPixels)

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
        },
        leftFacingNonEmptyPixels: step1LeftSample.nonEmptyPixels,
        leftFacingHit: leftHeadCheck.hitResult,
        wave19MotionInspector: {
          facing: openMotionCheck.inspector.facing,
          facingScale: openMotionCheck.inspector.facingScale,
          motionState: openMotionCheck.inspector.motionState,
          autonomousMicroLifeDefault: openMotionCheck.autonomousMicroLifeDefault,
          autonomousMicroLifeDisabled: openMotionCheck.autonomousMicroLifeDisabled,
          autonomousMicroLifeRestored: openMotionCheck.autonomousMicroLifeRestored
        },
        debugOverlayCheck: {
          ok: true,
          enabledGlError: step1OverlayOnSample.glError,
          enabledNonEmptyPixels: step1OverlayOnSample.nonEmptyPixels,
          enabledFlag: openOverlayOnInspector.runtimeOptions.debugOverlay,
          disabledGlError: step1OverlayOffSample.glError,
          disabledFlag: openOverlayOffInspector.runtimeOptions.debugOverlay
        }
      },
      skeletonSpineRunner: {
        packId: runnerPack.packId,
        idle: step2Idle,
        jumping: step2Jump,
        walking: step2Walk
      },
      communitySpine42: {
        packId: communitySpinePack.packId,
        rigFormat: communitySpinePack.config.model.rigData.format,
        partCount: communitySpinePack.config.model.rigData.parts.length,
        timelineAdvanceNonEmptyPixels: step3TimelineSample.nonEmptyPixels,
        timelineAdvanceGlError: step3TimelineSample.glError,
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
      cubismStudioEnriched: {
        packId: enrichedPack.packId,
        rigSummary: enrichedRigSummary,
        motionIndex0: inspectorWave0.currentMotionIndex,
        motionIndex1: inspectorWave1.currentMotionIndex,
        menuExpressionCommand: menuSelectedLog.details && menuSelectedLog.details.expression,
        currentExpressionAfterMenu: inspectorAfterMenu.currentExpression,
        cubismLeftFacingNonEmptyPixels: step5bLeftSample.nonEmptyPixels,
        cubismLeftFacingGlError: step5bLeftSample.glError,
        cubismDebugOverlayCheck: {
          ok: true,
          enabledGlError: step5bOverlayOnSample.glError,
          enabledNonEmptyPixels: step5bOverlayOnSample.nonEmptyPixels,
          enabledFlag: inspector5bOverlayOn.runtimeOptions.debugOverlay,
          disabledGlError: step5bOverlayOffSample.glError,
          disabledFlag: inspector5bOverlayOff.runtimeOptions.debugOverlay
        },
        cubismParametersCount: postureStandingInspector.parameters.length,
        cubismDiagonalGazeGlError: Math.max(cubismDiag1Sample.glError, cubismDiag2Sample.glError),
        cubismSpeechTestGlError: cubismSpeechTextSample.glError,
        cubismPassiveGazeApplied: { x: cubismPassiveGazeInspector.lookAtX, y: cubismPassiveGazeInspector.lookAtY },
        wave25PriorityCheck,
        wave25WheelZoomCheck: wheelZoomCheck,
        ...step5bSample
      },
      livePreviewBridge: {
        ok: Boolean(livePreviewResult && livePreviewResult.ok),
        source: livePreviewResult && livePreviewResult.source ? livePreviewResult.source : '',
        facing: livePreviewInspector.facing,
        lookAtX: livePreviewInspector.lookAtX,
        lookAtY: livePreviewInspector.lookAtY,
        autonomousMicroLife: livePreviewInspector.runtimeOptions.autonomousMicroLife,
        dizzyApplied: Number(dizzyInspector.motionState.dizzy),
        parameterOverridesApplied: paramOverrideInspector.parameterOverrides,
        parameterOverridesReset: resetOverridesInspector.parameterOverrides,
        debugOverlayEnabled: ipcOverlayOnInspector.runtimeOptions.debugOverlay,
        debugOverlayRestored: ipcOverlayOffInspector.runtimeOptions.debugOverlay,
        overlayWalkMoving: Boolean(overlayWalkWaveInspector.motionState && overlayWalkWaveInspector.motionState.moving),
        overlayActionsApplied: overlayNodInspector.overlayActions,
        overlayActionsCleared: clearOverlayInspector.overlayActions,
        overlayGlError: overlayWalkWaveSample.glError,
        overlayNonEmptyPixels: overlayWalkWaveSample.nonEmptyPixels,
        physicsTuningApplied: physicsTuningInspector.physicsTuning,
        physicsTuningReset: physicsResetInspector.physicsTuning,
        postureApplied: postureSittingInspector.motionState.posture,
        postureRestored: postureStandingInspector.motionState.posture
      },
      roundTrip: {
        live2dOpen: {
          ...step6OpenSample,
          parameterOverridesApplied: openInspectorBefore.parameterOverrides,
          parameterOverridesCleared: openInspectorCleared.parameterOverrides,
          parametersCount: openInspectorBefore.parameters.length,
          diagonalGazeGlError: Math.max(openDiag1Sample.glError, openDiag2Sample.glError),
          speechTestGlError: Math.max(openSpeechTextSample.glError, openVowelSample.glError)
        },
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
      stack: error && error.stack ? error.stack : '',
      diagnostics: {
        defaultStepTimeoutMs,
        consoleErrors: consoleErrors.slice(-20),
        pageErrors: pageErrors.slice(-20),
        lastLogs: recordedLogs.slice(-12).map((e) => ({
          event: e.event,
          level: e.level,
          message: e.message || '',
          details: e.details || {}
        }))
      }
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

const buildSpawnArgs = ({ harnessPath, userDataDir, noSandbox = false }) => {
  const args = [
    harnessPath,
    `--user-data-dir=${userDataDir}`
  ]
  if (noSandbox === true) {
    args.push('--no-sandbox')
  }
  return args
}

const formatSmokeFailureDetail = ({ report, childResult = {} } = {}) => {
  const stdoutTail = String(childResult.stdout || '').trim()
  const stderrTail = String(childResult.stderr || '').trim()
  const outputTail = [stderrTail, stdoutTail].filter(Boolean).join(' | ').slice(-800)

  const baseDetail = report?.error
    || outputTail
    || `exit code ${childResult.code} (signal ${childResult.signal || 'none'})`

  const parts = [baseDetail]
  const diagnostics = report?.diagnostics
  if (diagnostics && typeof diagnostics === 'object') {
    const diagParts = []
    if (Number.isFinite(Number(diagnostics.defaultStepTimeoutMs))) {
      diagParts.push(`stepTimeoutMs=${Number(diagnostics.defaultStepTimeoutMs)}`)
    }
    if (Array.isArray(diagnostics.consoleErrors) && diagnostics.consoleErrors.length > 0) {
      diagParts.push(`consoleErrors=[${diagnostics.consoleErrors.slice(-5).join(' ; ')}]`)
    }
    if (Array.isArray(diagnostics.pageErrors) && diagnostics.pageErrors.length > 0) {
      diagParts.push(`pageErrors=[${diagnostics.pageErrors.slice(-5).join(' ; ')}]`)
    }
    if (Array.isArray(diagnostics.lastLogs) && diagnostics.lastLogs.length > 0) {
      const eventNames = diagnostics.lastLogs.map((entry) => entry && entry.event).filter(Boolean)
      if (eventNames.length > 0) {
        diagParts.push(`lastLogs=[${eventNames.join(', ')}]`)
      }
    }
    if (diagParts.length > 0) {
      parts.push(`diagnostics(${diagParts.join(', ')})`)
    }
  }

  if (report?.error && outputTail) {
    parts.push(`outputTail=${outputTail}`)
  }

  return parts.join(' | ')
}

/**
 * Run the full 6-transition real Electron Live2D E2E smoke test in an isolated temp directory.
 * @param {{ repoRoot?: string, artifactsDir?: string, timeoutMs?: number, electronPath?: string, noSandbox?: boolean }} [options]
 * @returns {Promise<object>}
 */
async function runElectronLive2dSmoke({
  repoRoot = DEFAULT_REPO_ROOT,
  artifactsDir = '',
  timeoutMs = DEFAULT_TIMEOUT_MS,
  electronPath = '',
  noSandbox = false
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
    const smokePreloadPath = path.join(tempDir, 'smoke-stage-hook-preload.js')
    const enrichedCubismDir = buildEnrichedCommunityCubismPack(
      path.join(resolvedRoot, 'tests', 'fixtures', 'rig-packs', 'community-live2d-cubism'),
      path.join(tempDir, 'enriched-community-cubism')
    )
    const harnessPath = path.join(tempDir, 'smoke-harness.js')
    const configPath = path.join(tempDir, 'smoke-config.json')
    const resultPath = path.join(tempDir, 'smoke-result.json')

    fs.writeFileSync(mockCubismCorePath, `${buildMockCubismCoreScript()}\n`, 'utf8')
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
    fs.writeFileSync(harnessPath, buildElectronHarnessScript(), 'utf8')
    fs.writeFileSync(configPath, JSON.stringify({
      repoRoot: resolvedRoot,
      tempDir,
      fixtureRoot: path.join(resolvedRoot, 'tests', 'fixtures', 'rig-packs'),
      enrichedCubismDir,
      mockCubismCorePath,
      smokePreloadPath,
      resultPath,
      artifactsDir: resolvedArtifactsDir,
      timeoutMs: Math.round(timeoutMs)
    }, null, 2), 'utf8')

    const childEnv = { ...process.env }
    delete childEnv.ELECTRON_RUN_AS_NODE
    childEnv.OPENPET_USER_DATA_DIR = tempDir
    childEnv.OPENPET_ELECTRON_LIVE2D_SMOKE_CONFIG = configPath

    const effectiveNoSandbox = Boolean(noSandbox || process.env.OPENPET_ELECTRON_SMOKE_NO_SANDBOX === '1')
    const spawnArgs = buildSpawnArgs({
      harnessPath,
      userDataDir: tempDir,
      noSandbox: effectiveNoSandbox
    })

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
      const detail = formatSmokeFailureDetail({ report, childResult })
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
    `cubism-studio=${t.cubismStudioEnriched?.nonEmptyPixels || 0}px(expr=${t.cubismStudioEnriched?.currentExpressionAfterMenu || 'none'})`,
    `left=${t.live2dOpen?.leftFacingNonEmptyPixels || 0}px/${t.cubismStudioEnriched?.cubismLeftFacingNonEmptyPixels || 0}px`,
    `overlay=${t.live2dOpen?.debugOverlayCheck?.ok && t.cubismStudioEnriched?.cubismDebugOverlayCheck?.ok ? 'ok' : 'skip'}`,
    `live-preview=${t.livePreviewBridge?.ok ? 'ok' : 'skip'}`,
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
        timeoutMs: options.timeoutMs,
        noSandbox: options.noSandbox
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
  buildSpawnArgs,
  computeStepTimeoutMs,
  formatSmokeFailureDetail,
  resolveElectronExecutable,
  runElectronLive2dSmoke,
  buildMockCubismCoreScript,
  buildEnrichedCommunityCubismPack,
  formatSummaryLine
}
