#!/usr/bin/env node
'use strict'

const fs = require('node:fs')
const http = require('node:http')
const os = require('node:os')
const path = require('node:path')
const { URL } = require('node:url')

const {
  browserInstallPath,
  candidateDirectories,
  chromiumRevision,
  resolveBrowserRoot,
  resolveDefaultCacheDirectories
} = require('./run-full-node-tests')
const { importSpineToOpenRig } = require('../packages/shared/runtime/rig/spine-importer.cjs')

const REPO_ROOT = path.resolve(__dirname, '..')
const STAGE_DIR = path.join(REPO_ROOT, 'apps', 'desktop', 'src', 'stage')
const FIXTURE_ROOT = path.join(REPO_ROOT, 'tests', 'fixtures', 'rig-packs')

const GPU_LAUNCH_ARGS = [
  '--use-gl=angle',
  '--use-angle=swiftshader',
  '--enable-webgl',
  '--ignore-gpu-blocklist'
]

const MIME_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.cjs': 'application/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.png': 'image/png',
  '.atlas': 'text/plain; charset=utf-8',
  '.moc3': 'application/octet-stream'
}

const getPlatformChromiumExecutables = (platform = process.platform, architecture = process.arch) => {
  if (platform === 'darwin') {
    const dir = architecture === 'arm64' ? 'chrome-mac-arm64' : 'chrome-mac'
    const hsDir = architecture === 'arm64' ? 'chrome-headless-shell-mac-arm64' : 'chrome-headless-shell-mac'
    return [
      { prefix: 'chromium-', rel: path.join(dir, 'Google Chrome for Testing.app', 'Contents', 'MacOS', 'Google Chrome for Testing') },
      { prefix: 'chromium_headless_shell-', rel: path.join(hsDir, 'chrome-headless-shell') }
    ]
  }
  if (platform === 'win32') {
    return [
      { prefix: 'chromium-', rel: path.join('chrome-win64', 'chrome.exe') },
      { prefix: 'chromium-', rel: path.join('chrome-win', 'chrome.exe') },
      { prefix: 'chromium_headless_shell-', rel: path.join('chrome-headless-shell-win64', 'chrome-headless-shell.exe') }
    ]
  }
  return [
    { prefix: 'chromium-', rel: path.join('chrome-linux', 'chrome') },
    { prefix: 'chromium_headless_shell-', rel: path.join('chrome-headless-shell-linux64', 'chrome-headless-shell') }
  ]
}

const findAnyInstalledChromiumExecutable = (dirs) => {
  const layouts = getPlatformChromiumExecutables()
  for (const root of dirs) {
    if (!root || !fs.existsSync(root)) continue
    let entries = []
    try {
      entries = fs.readdirSync(root, { withFileTypes: true }).filter((d) => d.isDirectory())
    } catch {
      continue
    }
    for (const layout of layouts) {
      const matching = entries
        .filter((d) => d.name.startsWith(layout.prefix))
        .sort((a, b) => {
          const revA = Number(a.name.slice(layout.prefix.length)) || 0
          const revB = Number(b.name.slice(layout.prefix.length)) || 0
          return revB - revA
        })
      for (const entry of matching) {
        const exe = path.join(root, entry.name, layout.rel)
        if (fs.existsSync(exe)) return exe
      }
    }
  }
  return ''
}

const resolveChromiumExecutablePath = (chromium) => {
  const explicitExe = process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH
  if (explicitExe && fs.existsSync(explicitExe)) return explicitExe

  const { defaultCacheDirectory, fallbackCacheDirectory } = resolveDefaultCacheDirectories()
  const browserRoot = resolveBrowserRoot({
    revision: chromiumRevision,
    explicit: process.env.PLAYWRIGHT_BROWSERS_PATH,
    tempDirectory: os.tmpdir(),
    defaultCacheDirectory,
    fallbackCacheDirectory
  })
  if (browserRoot) {
    process.env.PLAYWRIGHT_BROWSERS_PATH = browserRoot
    const exactExe = browserInstallPath(browserRoot, 'chromium', chromiumRevision)
    if (exactExe && fs.existsSync(exactExe)) return exactExe
  }

  try {
    const defaultExe = chromium?.executablePath?.()
    if (defaultExe && fs.existsSync(defaultExe)) return defaultExe
  } catch {
    // Fall through to cache directory scan
  }

  const dirs = candidateDirectories({
    explicit: process.env.PLAYWRIGHT_BROWSERS_PATH,
    tempDirectory: os.tmpdir(),
    defaultCacheDirectory,
    fallbackCacheDirectory
  })
  return findAnyInstalledChromiumExecutable(dirs)
}

const launchChromiumWithFallback = async ({ chromium, headless = true }) => {
  const executablePath = resolveChromiumExecutablePath(chromium)
  if (!executablePath) {
    throw Object.assign(
      new Error('Playwright Chromium binary is not installed in cache or PLAYWRIGHT_BROWSERS_PATH'),
      { code: 'CHROMIUM_NOT_FOUND' }
    )
  }

  try {
    return await chromium.launch({
      headless,
      executablePath,
      args: GPU_LAUNCH_ARGS
    })
  } catch (gpuErr) {
    return chromium.launch({
      headless,
      executablePath
    }).catch(() => {
      throw gpuErr
    })
  }
}

const resolvePlaywrightChromium = () => {
  try {
    return require('playwright-core').chromium
  } catch {
    return require('@playwright/test').chromium
  }
}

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
})(window);
`.trim()

const buildTestHarnessHtml = () => `<!DOCTYPE html>
<html>
<head>
  <meta charset="UTF-8" />
  <title>OpenPet Rig Stage E2E Harness</title>
  <style>
    body { margin: 0; background: transparent; }
    #pet { position: relative; width: 320px; height: 320px; }
    #cat { position: absolute; left: 20px; bottom: 8px; width: 96px; height: 96px; background: #22c55e; }
    #pet-stage-canvas { position: absolute; left: 0; bottom: 0; display: none; }
    #fallback-preview-canvas { position: absolute; left: 0; top: 0; width: 128px; height: 128px; }
  </style>
</head>
<body>
  <main id="pet">
    <div id="cat"></div>
    <canvas id="pet-stage-canvas"></canvas>
    <canvas id="fallback-preview-canvas" width="128" height="128"></canvas>
  </main>
  <script src="/stage/rig-evaluator.js"></script>
  <script src="/stage/open-rig-stage.js"></script>
  <script src="/stage/live2d-cubism-stage.js"></script>
  <script src="/stage/pet-stage-controller.js"></script>
  <script>
    window.__diagnostics = [];
    window.__hitAreas = [];
    window.__viewports = [];
    window.__activeStage = null;
    window.__snapshots = {};

    window.__controller = window.OpenPetPetStage.createPetStageController({
      canvas: document.getElementById('pet-stage-canvas'),
      catEl: document.getElementById('cat'),
      openRigStageFactory: function (opts) {
        var stage = window.OpenPetOpenRigStage.createOpenRigStage(opts);
        window.__activeStage = stage;
        return stage;
      },
      cubismStageFactory: function (opts) {
        var stage = window.OpenPetLive2DCubismStage.createLive2DCubismStage(opts);
        window.__activeStage = stage;
        return stage;
      },
      onViewport: function (vp) { window.__viewports.push(vp); },
      onHitArea: function (hit) { window.__hitAreas.push(hit); },
      onDiagnostic: function (diag) { window.__diagnostics.push(diag); }
    });

    window.__sampleCanvas = function (canvasEl, key, renderTs) {
      var canvas = canvasEl || document.getElementById('pet-stage-canvas');
      if (renderTs != null && window.__activeStage && typeof window.__activeStage.renderNow === 'function') {
        window.__activeStage.renderNow(renderTs);
      }
      var w = canvas.width;
      var h = canvas.height;
      var pixels = new Uint8Array(w * h * 4);
      var gl = null;
      try { gl = canvas.getContext('webgl2'); } catch (_) {}
      if (gl && !gl.isContextLost()) {
        gl.finish();
        gl.readPixels(0, 0, w, h, gl.RGBA, gl.UNSIGNED_BYTE, pixels);
      } else {
        var ctx = canvas.getContext('2d');
        if (ctx) {
          var img = ctx.getImageData(0, 0, w, h);
          pixels.set(img.data);
        }
      }
      var nonTransparentPixels = 0;
      for (var i = 3; i < pixels.length; i += 4) {
        if (pixels[i] > 10) nonTransparentPixels += 1;
      }
      if (key) window.__snapshots[key] = pixels;
      return { width: w, height: h, nonTransparentPixels: nonTransparentPixels };
    };

    window.__diffSnapshots = function (keyA, keyB) {
      var a = window.__snapshots[keyA];
      var b = window.__snapshots[keyB];
      if (!a || !b || a.length !== b.length) return -1;
      var diffPixels = 0;
      for (var i = 0; i < a.length; i += 4) {
        var delta = Math.abs(a[i] - b[i]) + Math.abs(a[i + 1] - b[i + 1]) + Math.abs(a[i + 2] - b[i + 2]) + Math.abs(a[i + 3] - b[i + 3]);
        if (delta > 12) diffPixels += 1;
      }
      return diffPixels;
    };

    window.__findPeakLipSyncTs = function (minTs, maxTs) {
      for (var ts = minTs; ts <= maxTs; ts += 4) {
        if (Math.abs(Math.sin(ts * 0.024)) > 0.95) return ts;
      }
      return minTs + 65;
    };
  </script>
</body>
</html>`

const createSafeSubpath = (rootDir, relPath) => {
  const cleanRel = decodeURIComponent(relPath).replace(/^\/+/, '')
  const resolved = path.resolve(rootDir, cleanRel)
  const rootReal = path.resolve(rootDir)
  const left = process.platform === 'win32' ? rootReal.toLowerCase() : rootReal
  const right = process.platform === 'win32' ? resolved.toLowerCase() : resolved
  if (right !== left && !right.startsWith(`${left}${path.sep}`)) return null
  return resolved
}

const startHarnessServer = async () => {
  const spineDir = path.join(FIXTURE_ROOT, 'community-spine-42')
  const importedSpine = importSpineToOpenRig({
    skeletonJson: JSON.parse(fs.readFileSync(path.join(spineDir, 'chibi.json'), 'utf8')),
    atlasText: fs.readFileSync(path.join(spineDir, 'chibi.atlas'), 'utf8')
  })
  const importedSpineJson = JSON.stringify(importedSpine.rig)
  const mockCubismCoreJs = buildMockCubismCoreScript()
  const harnessHtml = buildTestHarnessHtml()

  const server = http.createServer((req, res) => {
    const reqUrl = new URL(req.url || '/', 'http://127.0.0.1')
    const pathname = reqUrl.pathname

    if (pathname === '/' || pathname === '/index.html') {
      res.writeHead(200, { 'Content-Type': MIME_TYPES['.html'] })
      res.end(harnessHtml)
      return
    }

    if (pathname === '/favicon.ico') {
      res.writeHead(204)
      res.end()
      return
    }

    if (pathname === '/mock-cubism-core.js') {
      res.writeHead(200, { 'Content-Type': MIME_TYPES['.js'] })
      res.end(mockCubismCoreJs)
      return
    }

    if (pathname === '/fixtures/community-spine-42/imported-rig.json') {
      res.writeHead(200, { 'Content-Type': MIME_TYPES['.json'] })
      res.end(importedSpineJson)
      return
    }

    if (pathname.startsWith('/stage/')) {
      const target = createSafeSubpath(STAGE_DIR, pathname.slice('/stage/'.length))
      if (target && fs.existsSync(target) && fs.statSync(target).isFile()) {
        const ext = path.extname(target).toLowerCase()
        res.writeHead(200, { 'Content-Type': MIME_TYPES[ext] || 'application/octet-stream' })
        fs.createReadStream(target).pipe(res)
        return
      }
    }

    if (pathname.startsWith('/fixtures/')) {
      const target = createSafeSubpath(FIXTURE_ROOT, pathname.slice('/fixtures/'.length))
      if (target && fs.existsSync(target) && fs.statSync(target).isFile()) {
        const ext = path.extname(target).toLowerCase()
        res.writeHead(200, { 'Content-Type': MIME_TYPES[ext] || 'application/octet-stream' })
        fs.createReadStream(target).pipe(res)
        return
      }
    }

    res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' })
    res.end('Not found')
  })

  await new Promise((resolve, reject) => {
    server.once('error', reject)
    server.listen(0, '127.0.0.1', resolve)
  })
  const addr = server.address()
  return {
    baseUrl: `http://127.0.0.1:${addr.port}`,
    close: () => new Promise((resolve) => server.close(resolve))
  }
}

const assertCondition = (cond, message) => {
  if (!cond) throw new Error(message)
}

async function runRigStageSmoke({ chromium = null, headless = true } = {}) {
  const resolvedChromium = chromium || resolvePlaywrightChromium()
  const server = await startHarnessServer()
  let browser = null

  try {
    browser = await launchChromiumWithFallback({ chromium: resolvedChromium, headless })
    const context = await browser.newContext({ viewport: { width: 400, height: 400 } })
    const page = await context.newPage()

    const pageErrors = []
    const consoleErrors = []
    page.on('pageerror', (err) => pageErrors.push(String(err?.stack || err)))
    page.on('console', (msg) => {
      if (msg.type() === 'error') consoleErrors.push(msg.text())
    })

    await page.goto(server.baseUrl, { waitUntil: 'networkidle' })
    const baseUrl = server.baseUrl

    // 1. live2d-open pack: idle, lookLeft vs lookRight, waving, happy, speaking + lipSync, hitTest
    const live2dOpenMetrics = await page.evaluate(async (origin) => {
      const ctrl = window.__controller
      const cfgRes = await ctrl.configure({
        renderMode: 'live2d-open',
        defaultAction: 'idle',
        clickAction: 'waving',
        model: {
          entryUrl: `${origin}/fixtures/live2d-open-mascot/rig.json`,
          baseUrl: `${origin}/fixtures/live2d-open-mascot/`,
          previewUrl: `${origin}/fixtures/live2d-open-mascot/preview.png`,
          canvasWidth: 256,
          canvasHeight: 256
        }
      }, 0.5)

      const canvasEl = document.getElementById('pet-stage-canvas')
      const catEl = document.getElementById('cat')
      const now0 = Date.now()
      const idleSample = window.__sampleCanvas(canvasEl, 'l2d_idle', now0)

      ctrl.setLookAt(-1, 0)
      window.__sampleCanvas(canvasEl, 'l2d_look_left', now0 + 50)
      ctrl.setLookAt(1, 0)
      window.__sampleCanvas(canvasEl, 'l2d_look_right', now0 + 100)
      ctrl.setLookAt(0, 0)

      ctrl.setAction('waving', { fadeInMs: 0 })
      window.__sampleCanvas(canvasEl, 'l2d_waving', now0 + 300)

      ctrl.setAction('happy', { expression: 'happy', fadeInMs: 0 })
      window.__sampleCanvas(canvasEl, 'l2d_happy', now0 + 600)

      ctrl.setAction('speaking', { fadeInMs: 0 })
      ctrl.setLipSync(0.9, 1000, 'a')
      const peakTs = window.__findPeakLipSyncTs(Date.now() + 50, Date.now() + 260)
      window.__sampleCanvas(canvasEl, 'l2d_speaking', peakTs)

      const rect = canvasEl.getBoundingClientRect()
      const headHit = ctrl.hitTest(rect.left + rect.width * 0.5, rect.top + rect.height * 0.36)
      const missHit = ctrl.hitTest(rect.left - 24, rect.top - 24)

      return {
        mode: ctrl.getMode(),
        rendererKind: cfgRes.state?.rendererKind,
        canvasDisplay: getComputedStyle(canvasEl).display,
        catDisplay: getComputedStyle(catEl).display,
        idlePixels: idleSample.nonTransparentPixels,
        lookDiffPixels: window.__diffSnapshots('l2d_look_left', 'l2d_look_right'),
        wavingDiffPixels: window.__diffSnapshots('l2d_idle', 'l2d_waving'),
        happyDiffPixels: window.__diffSnapshots('l2d_idle', 'l2d_happy'),
        speakingDiffPixels: window.__diffSnapshots('l2d_idle', 'l2d_speaking'),
        headHit,
        missHit
      }
    }, baseUrl)

    assertCondition(live2dOpenMetrics.mode === 'live2d-open', 'Expected live2d-open mode')
    assertCondition(live2dOpenMetrics.canvasDisplay === 'block', 'Expected canvas visible in live2d-open')
    assertCondition(live2dOpenMetrics.catDisplay === 'none', 'Expected #cat hidden in live2d-open')
    assertCondition(live2dOpenMetrics.idlePixels > 100, `Expected live2d-open idlePixels > 100, got ${live2dOpenMetrics.idlePixels}`)
    assertCondition(live2dOpenMetrics.lookDiffPixels > 20, `Expected lookLeft vs lookRight diff > 20, got ${live2dOpenMetrics.lookDiffPixels}`)
    assertCondition(live2dOpenMetrics.wavingDiffPixels > 20, `Expected waving diff > 20, got ${live2dOpenMetrics.wavingDiffPixels}`)
    assertCondition(live2dOpenMetrics.happyDiffPixels > 20, `Expected happy diff > 20, got ${live2dOpenMetrics.happyDiffPixels}`)
    assertCondition(live2dOpenMetrics.speakingDiffPixels > 20, `Expected speaking diff > 20, got ${live2dOpenMetrics.speakingDiffPixels}`)
    assertCondition(live2dOpenMetrics.headHit?.hit === true && live2dOpenMetrics.headHit?.areaId === 'head', `Expected head hit, got ${JSON.stringify(live2dOpenMetrics.headHit)}`)
    assertCondition(live2dOpenMetrics.missHit?.hit === false, `Expected miss outside character, got ${JSON.stringify(live2dOpenMetrics.missHit)}`)

    // 2. Hot-switch to skeleton-spine (runner + community imported Spine 4.2)
    const spineMetrics = await page.evaluate(async (origin) => {
      const ctrl = window.__controller
      const cfgRes = await ctrl.configure({
        renderMode: 'skeleton-spine',
        defaultAction: 'idle',
        clickAction: 'waving',
        model: {
          format: 'openpet-rig-v1',
          entryUrl: `${origin}/fixtures/skeleton-spine-runner/rig.json`,
          baseUrl: `${origin}/fixtures/skeleton-spine-runner/`,
          previewUrl: `${origin}/fixtures/skeleton-spine-runner/preview.png`,
          canvasWidth: 256,
          canvasHeight: 256
        }
      }, 0.5)

      const canvasEl = document.getElementById('pet-stage-canvas')
      const t0 = Date.now()
      const idleSample = window.__sampleCanvas(canvasEl, 'spine_idle', t0)

      ctrl.setAction('walking', { fadeInMs: 0 })
      window.__sampleCanvas(canvasEl, 'spine_walking', t0 + 225)

      ctrl.setAction('jumping', { fadeInMs: 0 })
      window.__sampleCanvas(canvasEl, 'spine_jumping', t0 + 520)

      // Also verify community Spine 4.2 imported via importSpineToOpenRig
      await ctrl.configure({
        renderMode: 'skeleton-spine',
        defaultAction: 'idle',
        model: {
          format: 'openpet-rig-v1',
          entryUrl: `${origin}/fixtures/community-spine-42/imported-rig.json`,
          baseUrl: `${origin}/fixtures/community-spine-42/`,
          canvasWidth: 256,
          canvasHeight: 256
        }
      }, 0.5)
      const c0 = Date.now()
      const communityIdle = window.__sampleCanvas(canvasEl, 'cspine_idle', c0)
      ctrl.setAction('walking', { fadeInMs: 0 })
      window.__sampleCanvas(canvasEl, 'cspine_walking', c0 + 300)

      return {
        mode: ctrl.getMode(),
        rendererKind: cfgRes.state?.rendererKind,
        idlePixels: idleSample.nonTransparentPixels,
        walkDiffPixels: window.__diffSnapshots('spine_idle', 'spine_walking'),
        jumpDiffPixels: window.__diffSnapshots('spine_idle', 'spine_jumping'),
        communityIdlePixels: communityIdle.nonTransparentPixels,
        communityWalkDiffPixels: window.__diffSnapshots('cspine_idle', 'cspine_walking')
      }
    }, baseUrl)

    assertCondition(spineMetrics.mode === 'skeleton-spine', 'Expected skeleton-spine mode')
    assertCondition(spineMetrics.idlePixels > 100, `Expected spine idlePixels > 100, got ${spineMetrics.idlePixels}`)
    assertCondition(spineMetrics.walkDiffPixels > 20, `Expected spine walking diff > 20, got ${spineMetrics.walkDiffPixels}`)
    assertCondition(spineMetrics.jumpDiffPixels > 20, `Expected spine jumping diff > 20, got ${spineMetrics.jumpDiffPixels}`)
    assertCondition(spineMetrics.communityIdlePixels > 100, `Expected community spine idlePixels > 100, got ${spineMetrics.communityIdlePixels}`)
    assertCondition(spineMetrics.communityWalkDiffPixels > 20, `Expected community spine walking diff > 20, got ${spineMetrics.communityWalkDiffPixels}`)

    // 3a. Hot-switch to live2d-cubism WITHOUT Core -> diagnostic + preview-fallback
    const cubismMissingMetrics = await page.evaluate(async (origin) => {
      window.__diagnostics.length = 0
      const ctrl = window.__controller
      const cfgRes = await ctrl.configure({
        renderMode: 'live2d-cubism',
        defaultAction: 'idle',
        model: {
          modelJsonUrl: `${origin}/fixtures/community-live2d-cubism/Mascot.model3.json`,
          baseUrl: `${origin}/fixtures/community-live2d-cubism/`,
          previewUrl: `${origin}/fixtures/community-live2d-cubism/preview.png`,
          canvasWidth: 256,
          canvasHeight: 256
        }
      }, 0.5)

      // Also verify preview-fallback renders visible pixels on a fresh 2D canvas when Core is absent
      const fallbackStage = window.OpenPetLive2DCubismStage.createLive2DCubismStage({
        canvas: document.getElementById('fallback-preview-canvas'),
        onDiagnostic: () => {}
      })
      const fallbackLoad = await fallbackStage.load({
        defaultAction: 'idle',
        model: {
          modelJsonUrl: `${origin}/fixtures/community-live2d-cubism/Mascot.model3.json`,
          baseUrl: `${origin}/fixtures/community-live2d-cubism/`,
          previewUrl: `${origin}/fixtures/community-live2d-cubism/preview.png`
        }
      })
      const fallbackSample = window.__sampleCanvas(document.getElementById('fallback-preview-canvas'), 'cubism_fallback')
      fallbackStage.dispose()

      return {
        mode: ctrl.getMode(),
        coreAvailable: cfgRes.state?.coreAvailable,
        modelLoaded: cfgRes.state?.modelLoaded,
        hasCoreMissingDiagnostic: window.__diagnostics.some((d) => d.event === 'live2d.cubism.core-missing'),
        fallbackMode: fallbackLoad.mode,
        fallbackPreviewPixels: fallbackSample.nonTransparentPixels
      }
    }, baseUrl)

    assertCondition(cubismMissingMetrics.mode === 'live2d-cubism', 'Expected live2d-cubism mode')
    assertCondition(cubismMissingMetrics.coreAvailable === false, 'Expected coreAvailable=false without Core')
    assertCondition(cubismMissingMetrics.hasCoreMissingDiagnostic === true, 'Expected live2d.cubism.core-missing diagnostic')
    assertCondition(cubismMissingMetrics.fallbackMode === 'preview-fallback', 'Expected preview-fallback mode')
    assertCondition(cubismMissingMetrics.fallbackPreviewPixels > 100, `Expected fallback preview pixels > 100, got ${cubismMissingMetrics.fallbackPreviewPixels}`)

    // 3b. Hot-switch to live2d-cubism WITH dynamic cubismCoreUrl -> script injection + WebGL2 rendering
    const cubismCoreMetrics = await page.evaluate(async (origin) => {
      window.__diagnostics.length = 0
      const ctrl = window.__controller
      const cfgRes = await ctrl.configure({
        renderMode: 'live2d-cubism',
        defaultAction: 'idle',
        cubismCoreUrl: `${origin}/mock-cubism-core.js`,
        model: {
          modelJsonUrl: `${origin}/fixtures/community-live2d-cubism/Mascot.model3.json`,
          baseUrl: `${origin}/fixtures/community-live2d-cubism/`,
          previewUrl: `${origin}/fixtures/community-live2d-cubism/preview.png`,
          canvasWidth: 256,
          canvasHeight: 256
        }
      }, 0.5)

      const canvasEl = document.getElementById('pet-stage-canvas')
      const t0 = Date.now()
      const idleSample = window.__sampleCanvas(canvasEl, 'cubism_idle', t0)

      ctrl.setLookAt(0.9, -0.4)
      ctrl.setAction('Wave', { expression: 'happy' })
      ctrl.setLipSync(0.85, 1000, 'a')
      window.__sampleCanvas(canvasEl, 'cubism_moved', t0 + 300)

      const rect = canvasEl.getBoundingClientRect()
      const headHit = ctrl.hitTest(rect.left + rect.width * 0.5, rect.top + rect.height * 0.3)
      const missHit = ctrl.hitTest(rect.left + rect.width * 0.04, rect.top + rect.height * 0.04)

      return {
        mode: ctrl.getMode(),
        globalCoreLoaded: Boolean(window.Live2DCubismCore && window.Live2DCubismCore.Model),
        coreAvailable: cfgRes.state?.coreAvailable,
        modelLoaded: cfgRes.state?.modelLoaded,
        rendererKind: cfgRes.state?.rendererKind,
        hasCoreReadyDiagnostic: window.__diagnostics.some((d) => d.event === 'live2d.cubism.core-ready'),
        idlePixels: idleSample.nonTransparentPixels,
        motionDiffPixels: window.__diffSnapshots('cubism_idle', 'cubism_moved'),
        headHit,
        missHit
      }
    }, baseUrl)

    assertCondition(cubismCoreMetrics.globalCoreLoaded === true, 'Expected dynamic script injection to load window.Live2DCubismCore')
    assertCondition(cubismCoreMetrics.coreAvailable === true, 'Expected coreAvailable=true')
    assertCondition(cubismCoreMetrics.modelLoaded === true, 'Expected modelLoaded=true')
    assertCondition(cubismCoreMetrics.hasCoreReadyDiagnostic === true, 'Expected live2d.cubism.core-ready diagnostic')
    assertCondition(cubismCoreMetrics.idlePixels > 100, `Expected cubism idlePixels > 100, got ${cubismCoreMetrics.idlePixels}`)
    assertCondition(cubismCoreMetrics.motionDiffPixels > 20, `Expected cubism motion/lookAt diff > 20, got ${cubismCoreMetrics.motionDiffPixels}`)
    assertCondition(cubismCoreMetrics.headHit?.hit === true && cubismCoreMetrics.headHit?.areaId === 'Head', `Expected cubism Head hit, got ${JSON.stringify(cubismCoreMetrics.headHit)}`)
    assertCondition(cubismCoreMetrics.missHit?.hit === false, `Expected cubism miss, got ${JSON.stringify(cubismCoreMetrics.missHit)}`)

    // 4. Hot-switch back to sprite-atlas, then once more back to live2d-open
    const roundTripMetrics = await page.evaluate(async (origin) => {
      const ctrl = window.__controller
      const canvasEl = document.getElementById('pet-stage-canvas')
      const catEl = document.getElementById('cat')

      await ctrl.configure({
        renderMode: 'sprite-atlas',
        defaultAction: 'idle',
        actions: []
      }, 0.5)

      const spriteCanvasDisplay = getComputedStyle(canvasEl).display
      const spriteCatDisplay = getComputedStyle(catEl).display
      const cubismStatsAfterDispose = { ...(window.__cubismStubStats || {}) }

      await ctrl.configure({
        renderMode: 'live2d-open',
        defaultAction: 'idle',
        model: {
          entryUrl: `${origin}/fixtures/live2d-open-mascot/rig.json`,
          baseUrl: `${origin}/fixtures/live2d-open-mascot/`,
          previewUrl: `${origin}/fixtures/live2d-open-mascot/preview.png`,
          canvasWidth: 256,
          canvasHeight: 256
        }
      }, 0.5)

      const restoredSample = window.__sampleCanvas(canvasEl, 'l2d_restored', Date.now())
      const restoredCanvasDisplay = getComputedStyle(canvasEl).display
      const restoredCatDisplay = getComputedStyle(catEl).display
      ctrl.dispose()

      return {
        spriteCanvasDisplay,
        spriteCatDisplay,
        cubismStatsAfterDispose,
        restoredCanvasDisplay,
        restoredCatDisplay,
        restoredPixels: restoredSample.nonTransparentPixels
      }
    }, baseUrl)

    assertCondition(roundTripMetrics.spriteCanvasDisplay === 'none', `Expected canvas hidden in sprite-atlas, got ${roundTripMetrics.spriteCanvasDisplay}`)
    assertCondition(roundTripMetrics.spriteCatDisplay !== 'none', `Expected #cat visible in sprite-atlas, got ${roundTripMetrics.spriteCatDisplay}`)
    assertCondition(roundTripMetrics.cubismStatsAfterDispose.modelReleased >= 1, 'Expected Cubism model.release() on mode switch')
    assertCondition(roundTripMetrics.cubismStatsAfterDispose.mocReleased >= 1, 'Expected Cubism moc.release() on mode switch')
    assertCondition(roundTripMetrics.restoredCanvasDisplay === 'block', 'Expected canvas visible after switching back to live2d-open')
    assertCondition(roundTripMetrics.restoredCatDisplay === 'none', 'Expected #cat hidden after switching back to live2d-open')
    assertCondition(roundTripMetrics.restoredPixels > 100, `Expected restored live2d-open pixels > 100, got ${roundTripMetrics.restoredPixels}`)

    assertCondition(pageErrors.length === 0, `Uncaught pageerrors: ${pageErrors.join(' | ')}`)
    assertCondition(consoleErrors.length === 0, `Console errors: ${consoleErrors.join(' | ')}`)

    return {
      ok: true,
      live2dOpen: live2dOpenMetrics,
      skeletonSpine: spineMetrics,
      cubismMissing: cubismMissingMetrics,
      cubismCore: cubismCoreMetrics,
      roundTrip: roundTripMetrics,
      pageErrors,
      consoleErrors
    }
  } finally {
    if (browser) await browser.close().catch(() => {})
    await server.close().catch(() => {})
  }
}

if (require.main === module) {
  const asJson = process.argv.includes('--json')
  runRigStageSmoke()
    .then((report) => {
      if (asJson) {
        console.log(JSON.stringify(report, null, 2))
      } else {
        console.log(
          `[smoke-rig-stage] PASS: live2d-open=${report.live2dOpen.idlePixels}px (diff=${report.live2dOpen.lookDiffPixels}/${report.live2dOpen.wavingDiffPixels}/${report.live2dOpen.speakingDiffPixels}), ` +
          `spine=${report.skeletonSpine.idlePixels}px (walk=${report.skeletonSpine.walkDiffPixels}, jump=${report.skeletonSpine.jumpDiffPixels}), ` +
          `cubism=${report.cubismCore.idlePixels}px (diff=${report.cubismCore.motionDiffPixels}), roundTrip=${report.roundTrip.restoredPixels}px`
        )
      }
    })
    .catch((err) => {
      console.error(err?.stack || err)
      process.exit(1)
    })
}

module.exports = {
  GPU_LAUNCH_ARGS,
  launchChromiumWithFallback,
  resolveChromiumExecutablePath,
  runRigStageSmoke
}
