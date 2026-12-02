const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')
const vm = require('node:vm')
const { EventEmitter } = require('node:events')
const sharp = require('sharp')

const {
  isPathInsideRoot,
  renameWithWindowsRetrySync,
  resolveMediaBinary,
  rmWithWindowsRetrySync
} = require('../../examples/plugins/creator-studio/lib/fs-utils')
const { extractVideoFrames } = require('../../examples/plugins/creator-studio/lib/video-decoder')
const { createPluginProcessEnv } = require('../../apps/desktop/src/services/plugin-process-support')
const { createCreatorReferenceService } = require('../../apps/desktop/src/services/creator-reference-service')
const { syncBundledPlugins, getDirectoryPackageHash } = require('../../apps/desktop/src/services/bundled-plugin-sync-service')
const { createPetRendererElements, createSpriteImage } = require('../fixtures/pet-renderer-elements')

test('Creator Studio fs-utils retries transient Windows NTFS rename locks and passes rmSync retry options', () => {
  let attempts = 0
  renameWithWindowsRetrySync('a.tmp', 'a.json', {
    platform: 'win32',
    baseDelayMs: 1,
    fsImpl: {
      renameSync: () => {
        attempts += 1
        if (attempts < 3) {
          const err = new Error('busy')
          err.code = attempts === 1 ? 'EBUSY' : 'EPERM'
          throw err
        }
      }
    }
  })
  assert.equal(attempts, 3)

  let capturedRmOptions = null
  rmWithWindowsRetrySync('C:\\temp\\frames', { recursive: true, force: true }, {
    platform: 'win32',
    fsImpl: {
      rmSync: (_target, options) => {
        capturedRmOptions = options
      }
    }
  })
  assert.equal(capturedRmOptions.maxRetries, 6)
  assert.equal(capturedRmOptions.retryDelay, 40)
})

test('Creator Studio fs-utils compares Windows drive paths case-insensitively and resolves ffmpeg/ffprobe', () => {
  assert.equal(
    isPathInsideRoot('E:\\Users\\Mango\\Data', 'e:\\users\\mango\\data\\runs\\r1\\run.json', { platform: 'win32' }),
    true
  )
  assert.equal(
    isPathInsideRoot('E:\\Users\\Mango\\Data', 'e:\\users\\mango\\data-other\\run.json', { platform: 'win32' }),
    false
  )

  assert.equal(
    resolveMediaBinary('ffmpeg', 'OPENPET_FFMPEG_PATH', {
      platform: 'win32',
      env: { OPENPET_FFMPEG_PATH: 'D:\\tools\\ffmpeg.exe' }
    }),
    'D:\\tools\\ffmpeg.exe'
  )

  const wingetLink = path.join('C:\\Users\\mango\\AppData\\Local', 'Microsoft', 'WinGet', 'Links', 'ffprobe.exe')
  assert.equal(
    resolveMediaBinary('ffprobe', 'OPENPET_FFPROBE_PATH', {
      platform: 'win32',
      env: {
        Path: 'C:\\Windows\\System32',
        LOCALAPPDATA: 'C:\\Users\\mango\\AppData\\Local'
      },
      existsSync: (candidate) => candidate === wingetLink
    }),
    wingetLink
  )
})

test('video-decoder passes windowsHide and waits for child close on abort before rejecting', async () => {
  const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'openpet-video-decoder-win-'))
  try {
    const videoPath = path.join(tempDir, 'clip.mp4')
    fs.writeFileSync(videoPath, 'synthetic-video')
    const spawnCalls = []
    let closedBeforeReject = false
    const controller = new AbortController()

    const spawnImpl = (command, args, options) => {
      spawnCalls.push({ command, args, options })
      const child = new EventEmitter()
      child.stdout = new EventEmitter()
      child.stderr = new EventEmitter()
      child.exitCode = null
      child.kill = () => {
        setTimeout(() => {
          child.exitCode = 1
          closedBeforeReject = true
          child.emit('close', 1)
        }, 25)
      }
      setImmediate(() => controller.abort(Object.assign(new Error('aborted'), { code: 'ABORT_ERR' })))
      return child
    }

    await assert.rejects(
      () => extractVideoFrames({
        videoPath,
        outputDir: 'runs/r1/frames',
        dataDir: tempDir,
        spawnImpl,
        signal: controller.signal
      }),
      /aborted/
    )
    assert.equal(spawnCalls[0].options.windowsHide, true)
    assert.equal(closedBeforeReject, true, 'abort must wait for child close so NTFS frame handles release first')
  } finally {
    fs.rmSync(tempDir, { recursive: true, force: true })
  }
})

test('Creator Studio dashboard HTML has unique import-readiness-panel ID and Windows 11 font stack', () => {
  const htmlPath = path.join(
    __dirname,
    '..',
    '..',
    'examples',
    'plugins',
    'creator-studio',
    'web',
    'dashboard',
    'index.html'
  )
  const html = fs.readFileSync(htmlPath, 'utf8')
  const idMatches = html.match(/id="import-readiness-panel"/g) || []
  assert.equal(idMatches.length, 1)
  assert.match(html, /Segoe UI Variable Text/)
  assert.match(html, /Microsoft YaHei UI/)
})

test('createPluginProcessEnv preserves Windows env.Path when env.PATH is absent', () => {
  const env = createPluginProcessEnv({
    env: {
      Path: 'C:\\Windows\\System32;C:\\ffmpeg\\bin',
      SystemRoot: 'C:\\Windows'
    },
    platform: 'win32',
    modulePaths: [],
    runAsNode: true
  })
  assert.equal(env.PATH, 'C:\\Windows\\System32;C:\\ffmpeg\\bin')
  assert.equal(env.SystemRoot, 'C:\\Windows')
  assert.equal(env.ELECTRON_RUN_AS_NODE, '1')
})

test('creator-reference-service preserves clean uploaded fileName without UUID prefix and encodes colon targetIds', async () => {
  const tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'openpet-ref-win-'))
  try {
    const pngBuffer = await sharp({
      create: { width: 32, height: 32, channels: 4, background: { r: 255, g: 140, b: 66, alpha: 1 } }
    }).png().toBuffer()

    let state = {}
    const settingsService = {
      get: () => JSON.parse(JSON.stringify(state)),
      save: (next) => {
        state = JSON.parse(JSON.stringify(next))
        return state
      }
    }
    const service = createCreatorReferenceService({
      settingsService,
      referenceRoot: path.join(tempRoot, 'references'),
      now: () => '2026-12-02T00:00:00.000Z'
    })

    const approval = service.approveSourceBuffer({
      data: pngBuffer,
      fileName: 'mori (front).png',
      mimeType: 'image/png'
    })
    assert.equal(approval.fileName, 'mori-front.png')

    const bound = await service.bindReference({
      targetType: 'pet-pack',
      targetId: 'ns:mori-pack',
      referenceToken: approval.referenceToken
    })
    assert.equal(bound.reference.fileName, 'mori-front.png')
    assert.equal(path.basename(bound.reference.assetPath), 'mori-front.png')
    assert.ok(bound.reference.assetPath.includes('ns%3Amori-pack'))
    assert.ok(fs.existsSync(bound.reference.assetPath))

    const deleted = service.deleteReference({
      targetType: 'pet-pack',
      targetId: 'ns:mori-pack'
    })
    assert.equal(deleted.deleted, true)
    assert.equal(fs.existsSync(bound.reference.assetPath), false)
  } finally {
    fs.rmSync(tempRoot, { recursive: true, force: true })
  }
})

test('syncBundledPlugins stages copy atomically and tolerates concurrent Windows sync when hash matches', () => {
  const tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'openpet-bundled-sync-win-'))
  try {
    const bundledDir = path.join(tempRoot, 'bundled', 'demo-plugin')
    const pluginDir = path.join(tempRoot, 'installed')
    fs.mkdirSync(bundledDir, { recursive: true })
    fs.writeFileSync(path.join(bundledDir, 'plugin.json'), JSON.stringify({
      id: 'openpet.demo-sync',
      name: 'Demo Sync',
      version: '1.0.0',
      main: 'index.js',
      permissions: []
    }, null, 2))
    fs.writeFileSync(path.join(bundledDir, 'index.js'), 'module.exports = {}\n')

    let state = {}
    const settingsService = {
      get: () => JSON.parse(JSON.stringify(state)),
      save: (next) => {
        state = JSON.parse(JSON.stringify(next))
        return state
      }
    }

    const res = syncBundledPlugins({
      pluginDir,
      bundledPluginDirs: [bundledDir],
      settingsService
    })
    assert.equal(res.synced.length, 1)
    const targetDir = path.join(pluginDir, 'openpet.demo-sync')
    assert.equal(getDirectoryPackageHash(targetDir), getDirectoryPackageHash(bundledDir))
    const leftovers = fs.readdirSync(pluginDir).filter((name) => name.includes('.staging-'))
    assert.deepEqual(leftovers, [])
  } finally {
    fs.rmSync(tempRoot, { recursive: true, force: true })
  }
})

test('Backend Creator domain redact preserves API endpoints and slash prompts while redacting host paths', async (t) => {
  const [{ openDatabase }, { migrate }, { createCreatorDomain }] = await Promise.all([
    import('../../services/backend/store/db.js'),
    import('../../services/backend/store/migrate.js'),
    import('../../services/backend/domains/creator/index.js')
  ])
  const db = await openDatabase({ file: ':memory:' })
  migrate({ db })
  t.after(() => db.close())

  const creator = createCreatorDomain({
    db,
    shell: {
      request: async (request) => ({
        body: {
          type: 'creator.result',
          operation: request.operation,
          ok: true,
          result: {
            endpoint: '/images/edits',
            promptEcho: '/chibi orange tabby cat',
            posixPath: '/private/var/secret.png',
            winPath: 'C:\\Users\\mango\\Pictures\\secret.png',
            uncPath: '\\\\nas\\share\\secret.png',
            fileUrlPath: 'file:///C:/Users/mango/secret.png',
            inputTokens: 512,
            apiKey: 'sk-live-secret'
          }
        }
      })
    },
    enqueueJob: (input) => ({ id: input.id })
  })

  const flow = creator.createFlow({
    name: 'slash-prompt-flow',
    config: {
      prompt: '/chibi cute cat',
      endpoint: '/images/edits',
      localPath: 'E:\\secret\\ref.png',
      maxTokens: 1024
    }
  })
  assert.equal(flow.config.prompt, '/chibi cute cat')
  assert.equal(flow.config.endpoint, '/images/edits')
  assert.equal(flow.config.localPath, '[path-redacted]')
  assert.equal(flow.config.maxTokens, 1024)

  const state = await creator.getState()
  assert.equal(state.endpoint, '/images/edits')
  assert.equal(state.promptEcho, '/chibi orange tabby cat')
  assert.equal(state.posixPath, '[path-redacted]')
  assert.equal(state.winPath, '[path-redacted]')
  assert.equal(state.uncPath, '[path-redacted]')
  assert.equal(state.fileUrlPath, '[path-redacted]')
  assert.equal(state.inputTokens, 512)
  assert.equal(state.apiKey, '[redacted]')
})

test('Desktop pet renderer encodes parentheses and apostrophes in file:// sprite CSS url and busts cache on reload', async () => {
  const rendererSource = fs.readFileSync(path.join(__dirname, '..', '..', 'apps', 'desktop', 'renderer.js'), 'utf-8')
  const createStyle = () => ({
    values: {},
    setProperty(name, value) {
      this.values[name] = String(value)
    }
  })
  const createElement = (id = '') => ({
    id,
    style: createStyle(),
    dataset: {},
    textContent: '',
    children: [],
    classList: {
      values: new Set(),
      add(v) { this.values.add(v) },
      remove(v) { this.values.delete(v) },
      contains(v) { return this.values.has(v) }
    },
    appendChild(child) { this.children.push(child) },
    addEventListener() {},
    setPointerCapture() {},
    closest() { return null }
  })

  const elements = createPetRendererElements(createElement)
  const callbacks = {}
  const trickyFileUrl = "file:///C:/Users/John%20(Work)/AppData/Roaming/ibot/pet-packs/mori/sprites%20(mori's)/idle.png"
  const context = {
    console,
    document: {
      documentElement: { style: createStyle() },
      body: { style: createStyle() },
      getElementById: (id) => elements[id] ?? null,
      createElement: () => createElement()
    },
    window: {
      Image: createSpriteImage(),
      innerWidth: 300,
      innerHeight: 300,
      OpenPetCursorStyle: { resolvePetCursorStyle: () => '' },
      OpenPetHitbox: {
        getFrameHitbox: () => ({ left: 0, top: 0, right: 1, bottom: 1 }),
        getWindowHitbox: () => ({ left: 0, top: 0, right: 1, bottom: 1 }),
        getViewportHitbox: () => ({ left: 0, top: 0, right: 1, bottom: 1 }),
        isPointInHitbox: () => true
      },
      clearTimeout: () => {},
      addEventListener: () => {},
      setInterval: () => 0,
      setTimeout: () => 1,
      petAPI: {
        getAnimations: async () => ({
          defaultAction: 'idle',
          clickAction: 'idle',
          actions: [
            { id: 'idle', label: 'Idle', loop: true, sprite: trickyFileUrl, frameWidth: 64, frameHeight: 64, frameCount: 4, frameMs: 100 }
          ]
        }),
        setViewport: () => {},
        setMousePassthrough: () => {},
        recordAppLog: () => {},
        onSettingsChanged: () => {},
        onPetSay: () => {},
        onPetAction: () => {},
        onAnimationsChanged: (cb) => { callbacks.animations = cb },
        getBounds: async () => ({ x: 0, y: 0, width: 300, height: 300 }),
        getMovementState: async () => ({}),
        moveBy: async () => ({}),
        setPosition: () => {},
        quit: () => {},
        openSettings: () => {}
      }
    }
  }
  context.window.document = context.document
  context.globalThis = context
  vm.runInNewContext(rendererSource, context, { filename: 'renderer.js' })
  await new Promise((resolve) => setImmediate(resolve))

  const firstBg = elements.cat.style.backgroundImage
  assert.equal(typeof firstBg, 'string')
  assert.equal(firstBg.slice(4, -1).includes('('), false, 'inner CSS url must not contain unescaped (')
  assert.equal(firstBg.slice(4, -1).includes(')'), false, 'inner CSS url must not contain unescaped )')
  assert.equal(firstBg.includes("mori's"), false, 'inner CSS url must percent-encode apostrophes')
  assert.match(firstBg, /\?r=\d+\)$/)

  callbacks.animations({
    defaultAction: 'idle',
    clickAction: 'idle',
    actions: [
      { id: 'idle', label: 'Idle', loop: true, sprite: trickyFileUrl, frameWidth: 64, frameHeight: 64, frameCount: 4, frameMs: 100 }
    ]
  })
  const secondBg = elements.cat.style.backgroundImage
  assert.notEqual(secondBg, firstBg, 'reloading animations for a file:// Pet Pack must advance sprite cache revision')
})

test('Control Center useJob and useCreatorPane wire SSE open-state refresh and retry runId/cache invalidation', () => {
  const useJobSource = fs.readFileSync(
    path.join(__dirname, '..', '..', 'apps', 'control-center', 'src', 'hooks', 'useJob.ts'),
    'utf8'
  )
  assert.match(useJobSource, /shouldRefreshOnSseState/)

  const useCreatorPaneSource = fs.readFileSync(
    path.join(__dirname, '..', '..', 'apps', 'control-center', 'src', 'hooks', 'useCreatorPane.ts'),
    'utf8'
  )
  assert.match(useCreatorPaneSource, /creatorApi\.retryAction[\s\S]{0,160}submitCreatorJob\(nextResult,\s*'workflow',\s*runId\)/)
  assert.match(useCreatorPaneSource, /previewCacheRef\.current\.clear\(\)/)
})
