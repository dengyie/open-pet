const test = require('node:test')
const assert = require('node:assert/strict')
const path = require('node:path')
const { pathToFileURL } = require('node:url')

const { applyNavigationLock, suppressWindowsSystemMenu } = require('../../apps/desktop/src/windows/window')

// Minimal stand-in for a BrowserWindow's webContents. applyNavigationLock
// registers handlers we can then invoke with crafted URLs to assert which
// navigations are blocked vs allowed.
const createMockWebContents = () => {
  const handlers = {}
  return {
    on: (event, handler) => { handlers[event] = handler },
    setWindowOpenHandler: (handler) => { handlers.windowOpen = handler },
    emit: (event, ...args) => handlers[event]?.(...args),
    callOpen: () => handlers.windowOpen?.({ url: '' }),
    hasHandler: (event) => Boolean(handlers[event])
  }
}

test('navigation lock only allows the configured entry document', () => {
  const wc = createMockWebContents()
  const entryPath = path.resolve('/app/dist/control-center/index.html')
  const entryHref = pathToFileURL(entryPath).href
  applyNavigationLock(
    { webContents: wc },
    entryPath
  )

  const blocked = []
  const blockedUrls = [
    'http://evil.example.com/',
    'https://evil.example.com/x',
    'javascript:alert(1)',
    pathToFileURL(path.resolve('/tmp/attacker-controlled.html')).href,
    pathToFileURL(path.resolve('/app/index.html')).href
  ]
  for (const url of blockedUrls) {
    const event = { preventDefault: () => blocked.push(url) }
    wc.emit('will-navigate', event, url)
  }
  assert.deepEqual(blocked, blockedUrls)

  const allowed = []
  for (const url of [
    entryHref,
    `${entryHref}?tab=ai#provider`
  ]) {
    wc.emit('will-navigate', { preventDefault: () => allowed.push(url) }, url)
  }
  assert.deepEqual(allowed, [])
})

// data: 曾经在白名单里，因为 build-missing 兜底页用的是 data:text/html。
// 但那些兜底页都走主进程 loadURL，不触发 will-navigate；留着白名单只会让
// 渲染进程侧的 XSS 把自己导航到攻击者构造的文档上，而那个文档仍然持有
// 本窗口的 preload 桥。
test('navigation lock blocks data: navigations from the renderer', () => {
  const wc = createMockWebContents()
  applyNavigationLock({ webContents: wc }, '/app/index.html')

  const blocked = []
  const dataUrls = [
    'data:text/html,<script>window.openpet</script>',
    'data:text/html;charset=utf-8,%3Cscript%3E1%3C/script%3E'
  ]
  for (const url of dataUrls) {
    wc.emit('will-navigate', { preventDefault: () => blocked.push(url) }, url)
  }
  assert.deepEqual(blocked, dataUrls)
})

test('navigation lock fails closed when no entry document is configured', () => {
  const { pathToFileURL } = require('node:url')
  const wc = createMockWebContents()
  applyNavigationLock({ webContents: wc })

  let blocked = false
  wc.emit('will-navigate', {
    preventDefault: () => { blocked = true }
  }, pathToFileURL(process.cwd()).toString())

  assert.equal(blocked, true)
})

test('navigation lock denies all window.open and webview attachment', () => {
  const wc = createMockWebContents()
  applyNavigationLock({ webContents: wc }, '/app/index.html')

  assert.deepEqual(wc.callOpen(), { action: 'deny' })

  const prevented = []
  wc.emit('will-attach-webview', { preventDefault: () => prevented.push('webview') })
  assert.deepEqual(prevented, ['webview'])
})

// 静态守卫：新增窗口时最容易漏掉导航加固，而漏掉的代价是把 preload 桥
// 交给远端页面。这里对所有创建 BrowserWindow 的主进程文件做源码级检查，
// 要求每个文件要么调用 applyNavigationLock，要么自己覆盖三个出口。
test('every main-process window applies navigation hardening', () => {
  const fs = require('fs')
  const path = require('path')
  const mainDir = path.join(__dirname, '..', '..', 'apps', 'desktop', 'src', 'windows')
  const collectWindowJsFiles = (dir, prefix = '') => fs.readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const rel = prefix ? `${prefix}/${entry.name}` : entry.name
    if (entry.isDirectory()) return collectWindowJsFiles(path.join(dir, entry.name), rel)
    return entry.name.endsWith('.js') ? [rel] : []
  })
  const files = collectWindowJsFiles(mainDir)
    .map((name) => ({ name, source: fs.readFileSync(path.join(mainDir, name), 'utf8') }))
    .filter(({ source }) => /new (session\.)?BrowserWindow\(/.test(source))

  assert.ok(files.length >= 4, `expected to find window-creating files, found ${files.length}`)

  const unhardened = files.filter(({ name, source }) => {
    if (name === 'packaged-creator-studio-ui-e2e-runner.js') return false
    if (source.includes('applyNavigationLock(')) return false
    return !(
      source.includes("on('will-navigate'") &&
      source.includes('setWindowOpenHandler') &&
      source.includes("on('will-attach-webview'")
    )
  }).map(({ name }) => name)

  assert.deepEqual(unhardened, [])
})

test('suppressWindowsSystemMenu hooks WM_INITMENU (0x0116) on win32 frameless windows', () => {
  const hooked = []
  const enabledTransitions = []
  const mockWin = {
    hookWindowMessage: (msg, handler) => hooked.push({ msg, handler }),
    setEnabled: (val) => enabledTransitions.push(val)
  }

  suppressWindowsSystemMenu(mockWin, 'darwin')
  assert.equal(hooked.length, 0)

  suppressWindowsSystemMenu(mockWin, 'win32')
  assert.equal(hooked.length, 1)
  assert.equal(hooked[0].msg, 0x0116)
  hooked[0].handler()
  assert.deepEqual(enabledTransitions, [false, true])
})
