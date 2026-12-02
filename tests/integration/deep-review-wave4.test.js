"use strict"

const assert = require("node:assert/strict")
const { EventEmitter } = require("node:events")
const fs = require("node:fs")
const http = require("node:http")
const os = require("node:os")
const path = require("node:path")
const { test } = require("node:test")

const { isPathInside } = require("../../apps/desktop/src/services/json-file-utils")
const { createAppLogService } = require("../../apps/desktop/src/services/app-log-service")
const { createCompanionAudioLeaseService } = require("../../apps/desktop/src/services/companion-audio-lease-service")
const { createPetBubbleChatWindowManager } = require("../../apps/desktop/src/windows/pet-bubble-chat-window")
const { createHookCommand, createHookSenderScript } = require("../../examples/plugins/agent-awareness/commands/codex-hook-config")

test("Wave 4: isPathInside handles Win32 case-insensitivity and blocks cross-drive paths", () => {
  assert.equal(isPathInside("C:\\OpenPet\\Data", "c:\\openpet\\data\\runs\\run1\\file.png", { platform: "win32" }), true)
  assert.equal(isPathInside("C:\\OpenPet\\Data", "D:\\OpenPet\\Data\\file.png", { platform: "win32" }), false)
  assert.equal(isPathInside("/opt/openpet", "/opt/openpet", { allowEqual: false, platform: "linux" }), false)
})

test("Wave 4: local-http preserves token on empty-string patch and detects token leaks via hasTokenInText", async () => {
  const { createLocalHttpManager } = await import("../../services/backend/domains/local-http.js")
  const manager = createLocalHttpManager({
    secrets: { localHttpToken: "openpet-secret-token-xyz" },
  })
  const saved = await manager.setConfig({ enabled: false, host: "127.0.0.1", port: 0, token: "" })
  assert.equal(saved.tokenConfigured, true)
  assert.equal(manager.hasTokenInText("no secret here"), false)
  assert.equal(manager.hasTokenInText("leak openpet-secret-token-xyz"), true)
})

test("Wave 4: host rejects browser Origin CSRF and enforces sessionSecret on /__openpet/session", async () => {
  const { createBackendHost } = await import("../../services/backend/host.js")
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "openpet-wave4-host-"))
  const host = createBackendHost({
    port: 0,
    bridgePort: 48541,
    backendPort: 48542,
    dataDir: root,
    sessionSecret: "expected-host-secret",
  })
  const address = await host.listen()
  const req = (reqPath, headers = {}, body = { bridgeToken: "a".repeat(64), providerKeys: {} }) => new Promise((resolve, reject) => {
    const data = JSON.stringify(body)
    const request = http.request({
      host: "127.0.0.1",
      port: address.port,
      path: reqPath,
      method: "POST",
      headers: { "content-type": "application/json", "content-length": Buffer.byteLength(data), ...headers },
    }, (res) => {
      let text = ""
      res.on("data", (chunk) => { text += String(chunk) })
      res.on("end", () => resolve({ status: res.statusCode, text }))
    })
    request.on("error", reject)
    request.end(data)
  })
  try {
    const csrf = await req("/__openpet/session", { origin: "http://evil.example" })
    assert.equal(csrf.status, 403)
    const unauth = await req("/__openpet/session", { authorization: "Bearer wrong" })
    assert.equal(unauth.status, 401)
  } finally {
    await host.close()
    fs.rmSync(root, { recursive: true, force: true })
  }
})

test("Wave 4: prepareGeneratedImage rejects referenceImages outside userDataDir before fetch", async () => {
  const { createAiService } = await import("../../services/backend/domains/ai/image-generation.js")
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "openpet-wave4-img-"))
  const userDataDir = path.join(root, "user-data")
  const tmpDir = path.join(root, "tmp-job")
  const outsideFile = path.join(root, "secret.png")
  fs.mkdirSync(userDataDir, { recursive: true })
  fs.mkdirSync(tmpDir, { recursive: true })
  fs.writeFileSync(outsideFile, Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]))

  let fetchCount = 0
  const service = createAiService({
    userDataDir,
    settings: {
      read: () => ({
        version: 1,
        values: { models: { imageGeneration: { provider: "openai", baseUrl: "https://api.openai.com/v1", model: "gpt-image-1" } } },
      }),
      patch: async (req) => ({ version: 2, changedPaths: Object.keys(req.patch || {}) }),
    },
    secrets: { get: () => "sk-test-key" },
    fetchImpl: async () => {
      fetchCount += 1
      throw new Error("fetch must not run")
    },
  })

  await assert.rejects(
    () => service.prepareGeneratedImage({ prompt: "cat", referenceImages: [outsideFile] }, { tmpDir }),
    (err) => err?.code === "PERMISSION_DENIED"
  )
  assert.equal(fetchCount, 0)
  fs.rmSync(root, { recursive: true, force: true })
})

test("Wave 4: EventHub defers system.events-dropped while paused and flushes on drain", async () => {
  const { createEventHub, MAX_BUFFERED_FRAMES } = await import("../../services/backend/events/hub.js")
  const hub = createEventHub({ heartbeatMs: 60_000 })
  const writes = []
  const sink = new EventEmitter()
  sink.writable = true
  let shouldPause = true
  sink.write = (chunk) => {
    writes.push(String(chunk))
    return !shouldPause
  }
  sink.end = () => {}

  const sub = hub.subscribe({ topics: ["system", "jobs"], sink })
  for (let i = 0; i < MAX_BUFFERED_FRAMES + 10; i += 1) {
    hub.publish("job.progress", { jobId: `j-${i}`, phase: "gen", percent: i % 100 })
  }
  assert.equal(writes.some((w) => w.includes("system.events-dropped")), false)
  shouldPause = false
  sink.emit("drain")
  assert.equal(writes.some((w) => w.includes("system.events-dropped")), true)
  sub.unsubscribe()
  hub.closeAll()
})

test("Wave 4: progress throttle ignores NaN percent without stalling subsequent progress", async () => {
  const { createProgressThrottle } = await import("../../services/backend/jobs/progress.js")
  const emitted = []
  let nowMs = 1_000
  const throttle = createProgressThrottle({ onEmit: (frame) => emitted.push(frame), now: () => nowMs })
  throttle.report({ phase: "generating", percent: Number.NaN })
  assert.equal(emitted.length, 0)
  nowMs += 600
  throttle.report({ phase: "generating", percent: 45 })
  throttle.flush()
  assert.equal(emitted.length, 1)
  assert.equal(emitted[0].percent, 45)
})

test("Wave 4: codex-hook-config builds Windows node command and cross-platform data fallback", () => {
  const winCmd = createHookCommand({
    dataDir: "C:\\Users\\mango\\AppData\\Roaming\\ibot\\plugins\\.openpet\\openpet.agent-awareness\\data",
    port: 8795,
    scriptPath: "C:\\Users\\mango\\.codex\\hooks\\openpet-agent-awareness.js",
    platform: "win32",
  })
  assert.equal(winCmd, 'node "C:\\Users\\mango\\.codex\\hooks\\openpet-agent-awareness.js"')
  const script = createHookSenderScript({ dataDir: "", port: 8795 })
  assert.equal(script.includes("process.platform === 'win32'"), true)
  assert.equal(script.includes("process.env.APPDATA"), true)
})

test("Wave 4: companionAudioLeaseService validates durationMs and bubble window populates opt-in voiceUtterance", () => {
  let current = 10_000
  const leaseService = createCompanionAudioLeaseService({
    now: () => current,
    getSettings: () => ({ companion: { enabled: true, voice: { enabled: true, quietHours: { enabled: false } } } }),
  })
  assert.throws(() => leaseService.request({ ownerId: "p", role: "desktop-pet", clipId: "c", signalId: "s", durationMs: "" }), TypeError)
  assert.throws(() => leaseService.request({ ownerId: "p", role: "desktop-pet", clipId: "c", signalId: "s", durationMs: Number.NaN }), TypeError)
  assert.throws(() => leaseService.request({ ownerId: "p", role: "desktop-pet", clipId: "c", signalId: "s", durationMs: false }), TypeError)

  class FakeWindow {
    constructor() { this.visible = false; this.destroyed = false; this.webContents = { isDestroyed: () => false, send: () => {}, loadFile: () => {} } }
    isDestroyed() { return this.destroyed }
    isVisible() { return this.visible }
    showInactive() { this.visible = true }
    show() { this.visible = true }
    hide() { this.visible = false }
    moveTop() {}
    setBounds() {}
    getBounds() { return { x: 100, y: 100, width: 320, height: 220 } }
    setIgnoreMouseEvents() {}
    setAlwaysOnTop() {}
    setVisibleOnAllWorkspaces() {}
    on() {}
    once() {}
  }

  let voiceEnabled = false
  const manager = createPetBubbleChatWindowManager({
    getPetWindow: () => null,
    settingsService: {
      get: () => ({ petBubbleChat: { enabled: true, autoHide: true }, companion: { enabled: true, voice: { enabled: voiceEnabled } } }),
    },
    BrowserWindow: FakeWindow,
    companionAudioLeaseService: leaseService,
  })
  manager.showMessage({ text: "silent message", source: "ai", kind: "dialogue", role: "pet", requestId: "req-1" })
  assert.equal(manager.getState().voiceUtterance, null)

  voiceEnabled = true
  manager.showMessage({ text: "spoken message", source: "ai", kind: "dialogue", role: "pet", requestId: "req-2" })
  assert.equal(manager.getState().voiceUtterance?.text, "spoken message")
  assert.equal(leaseService.getSnapshot().active, true)

  manager.hide({ source: "test" })
  assert.equal(manager.getState().voiceUtterance, null)
  assert.equal(leaseService.getSnapshot().active, false)
  leaseService.dispose()
})

test("Wave 4: app-log-service compacts with hysteresis for production maxEntries >= 20", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "openpet-wave4-log-"))
  const logger = createAppLogService({ logDir: dir, maxEntries: 20 })
  const origRename = fs.renameSync
  let renameCount = 0
  fs.renameSync = (...args) => {
    renameCount += 1
    return origRename(...args)
  }
  try {
    for (let i = 0; i < 25; i += 1) {
      logger.record({ event: `ev.${i}`, message: `msg ${i}` })
    }
    assert.equal(renameCount, 0)
    for (let i = 25; i < 41; i += 1) {
      logger.record({ event: `ev.${i}`, message: `msg ${i}` })
    }
    assert.equal(renameCount, 1)
    assert.equal(logger.read({ limit: 50 }).length, 20)
  } finally {
    fs.renameSync = origRename
    fs.rmSync(dir, { recursive: true, force: true })
  }
})
