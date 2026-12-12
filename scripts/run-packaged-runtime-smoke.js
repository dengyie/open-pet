const { execFileSync, spawn } = require('child_process')
const fs = require('fs')
const os = require('os')
const path = require('path')

const { createPackagedRuntimeSmokeReport, writeReport } = require('./create-packaged-runtime-smoke-report')
const { REQUIRED_CHECKS, validateReport } = require('./validate-packaged-runtime-smoke-report')
const { validateReport: validateDesktopPickerReport } = require('./validate-desktop-picker-smoke-report')
const { sanitizeLogText } = require('../apps/desktop/src/services/log-safety')

const DEFAULT_RELEASE_DIR = path.join(__dirname, '..', 'release')
const DEFAULT_OUTPUT_DIR = path.join(__dirname, '..', 'docs', 'release-evidence', 'packaged-runtime')
const DEFAULT_TIMEOUT_MS = 30000
const DEFAULT_APP_PATH_LABEL = 'OpenPet.app'
const DEFAULT_SCREENSHOT_LABEL = 'packaged-runtime.png'
const DEFAULT_BUBBLE_SCREENSHOT_LABEL = 'packaged-runtime-bubble-chat.png'
const DEFAULT_PICKER_REPORT_LABEL = 'desktop-picker-smoke-report.json'
const DEFAULT_STDOUT_LABEL = 'packaged-runtime-stdout.txt'
const DEFAULT_STDERR_LABEL = 'packaged-runtime-stderr.txt'
const MAX_CHILD_TRANSCRIPT_CHARS = 64 * 1024

const usage = () => [
  'Usage: node scripts/run-packaged-runtime-smoke.js [options]',
  '',
  'Options:',
  '  --app <OpenPet.app|exe>       Packaged app to launch; defaults to artifact discovered in --release-dir',
  '  --release-dir <dir>           Release artifact directory; default release/',
  '  --output-dir <dir>            Evidence session directory',
  '  --report-output <report.json> Write merged packaged runtime report here',
  '  --desktop-picker-report <json> Link a ready desktop picker smoke report',
  '  --source-branch <name>        Declared source branch for the evidence baseline',
  '  --source-commit <sha>         Declared source commit for the evidence baseline',
  '  --timeout-ms <ms>             Wait for packaged app evidence file',
  '  --allow-pending-picker        Link a structurally valid partial picker report; unresolved checks stay pending',
  '  --help',
  '',
  'This launches the packaged app with OpenPet runtime-smoke environment variables, waits for',
  'main-process evidence, and merges it into the existing packaged runtime smoke report schema.'
].join('\n')

const readValue = (argv, index, flag) => {
  const value = argv[index + 1]
  if (!value || value.startsWith('--')) throw new Error(`${flag} requires a value`)
  return value
}

const parseArgs = (argv) => {
  const options = {
    appPath: '',
    releaseDir: DEFAULT_RELEASE_DIR,
    outputDir: DEFAULT_OUTPUT_DIR,
    reportOutput: '',
    desktopPickerSmokeReport: '',
    sourceBranch: '',
    sourceCommit: '',
    timeoutMs: DEFAULT_TIMEOUT_MS,
    allowPendingPicker: false,
    help: false
  }

  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index]
    if (arg === '--help' || arg === '-h') {
      options.help = true
    } else if (arg === '--app') {
      options.appPath = readValue(argv, index, arg)
      index += 1
    } else if (arg === '--release-dir') {
      options.releaseDir = readValue(argv, index, arg)
      index += 1
    } else if (arg === '--output-dir') {
      options.outputDir = readValue(argv, index, arg)
      index += 1
    } else if (arg === '--report-output') {
      options.reportOutput = readValue(argv, index, arg)
      index += 1
    } else if (arg === '--desktop-picker-report') {
      options.desktopPickerSmokeReport = readValue(argv, index, arg)
      index += 1
    } else if (arg === '--source-branch') {
      options.sourceBranch = readValue(argv, index, arg)
      index += 1
    } else if (arg === '--source-commit') {
      options.sourceCommit = readValue(argv, index, arg)
      index += 1
    } else if (arg === '--timeout-ms') {
      options.timeoutMs = Number(readValue(argv, index, arg))
      index += 1
    } else if (arg === '--allow-pending-picker') {
      options.allowPendingPicker = true
    } else {
      throw new Error(`Unexpected argument: ${arg}`)
    }
  }
  if (!Number.isFinite(options.timeoutMs) || options.timeoutMs <= 0) throw new Error('--timeout-ms must be a positive number')
  return options
}

const sessionTimestamp = (date) => date.toISOString().replace(/[:.]/g, '-')

const createRuntimeSmokeSession = ({
  appPath,
  outputDir = DEFAULT_OUTPUT_DIR,
  platform = process.platform,
  arch = process.arch,
  now = () => new Date(),
  env = process.env,
  fsImpl = fs,
  mkdtempSyncImpl
} = {}) => {
  const generatedAt = now()
  const sessionId = `${sessionTimestamp(generatedAt)}-${platform}-${arch}`
  const sessionDir = path.resolve(outputDir, sessionId)
  const evidencePath = path.join(sessionDir, 'packaged-runtime-smoke-evidence.json')
  const screenshotPath = path.join(sessionDir, 'screenshots', 'packaged-runtime.png')
  const bubbleScreenshotPath = path.join(sessionDir, 'screenshots', 'packaged-runtime-bubble-chat.png')
  const stdoutPath = path.join(sessionDir, DEFAULT_STDOUT_LABEL)
  const stderrPath = path.join(sessionDir, DEFAULT_STDERR_LABEL)
  const explicitUserDataDir = String(env?.OPENPET_USER_DATA_DIR || '').trim()
  const ownsTempUserDataDir = !explicitUserDataDir
  const userDataDir = explicitUserDataDir
    ? path.resolve(explicitUserDataDir)
    : (mkdtempSyncImpl || fsImpl.mkdtempSync || fs.mkdtempSync)(path.join(os.tmpdir(), 'openpet-packaged-runtime-user-data-'))
  return {
    sessionId,
    sessionDir,
    evidencePath,
    screenshotPath,
    bubbleScreenshotPath,
    stdoutPath,
    stderrPath,
    userDataDir,
    ownsTempUserDataDir,
    env: {
      ...env,
      OPENPET_USER_DATA_DIR: userDataDir,
      OPENPET_PACKAGED_RUNTIME_SMOKE: '1',
      OPENPET_PACKAGED_RUNTIME_SMOKE_SESSION_ID: sessionId,
      OPENPET_PACKAGED_RUNTIME_SMOKE_OUTPUT: evidencePath,
      OPENPET_PACKAGED_RUNTIME_SMOKE_SCREENSHOT: screenshotPath,
      OPENPET_PACKAGED_RUNTIME_SMOKE_BUBBLE_SCREENSHOT: bubbleScreenshotPath,
      OPENPET_PACKAGED_RUNTIME_SMOKE_STDOUT: stdoutPath,
      OPENPET_PACKAGED_RUNTIME_SMOKE_STDERR: stderrPath,
      OPENPET_PACKAGED_RUNTIME_SMOKE_APP_PATH: appPath || ''
    }
  }
}

const createChildTranscriptCapture = ({ child, stdoutPath, stderrPath, fsImpl = fs, maxChars = MAX_CHILD_TRANSCRIPT_CHARS, secretValues = [] } = {}) => {
  const buffers = { stdout: [], stderr: [] }
  const lengths = { stdout: 0, stderr: 0 }
  const truncated = { stdout: false, stderr: false }
  const redactionLookahead = Math.min(maxChars, Math.max(1024, ...secretValues.map((value) => String(value || '').length)))
  const captureLimit = maxChars + redactionLookahead
  let flushed = false
  const append = (stream, chunk) => {
    const text = Buffer.isBuffer(chunk) ? chunk.toString('utf8') : String(chunk ?? '')
    const remaining = captureLimit - lengths[stream]
    const captured = text.slice(0, Math.max(0, remaining))
    if (captured) buffers[stream].push(captured)
    lengths[stream] += captured.length
    if (lengths[stream] > maxChars || text.length > remaining) truncated[stream] = true
  }
  child?.stdout?.on?.('data', (chunk) => append('stdout', chunk))
  child?.stderr?.on?.('data', (chunk) => append('stderr', chunk))
  const childClosed = typeof child?.once === 'function'
    ? new Promise((resolve) => {
      child.once('close', resolve)
    })
    : Promise.resolve()
  const write = (filePath, stream) => {
    if (!filePath) return
    fsImpl.mkdirSync(path.dirname(path.resolve(filePath)), { recursive: true })
    const rawText = buffers[stream].join('')
    const leading = rawText.match(/^\s*/)?.[0] || ''
    const trailing = rawText.match(/\s*$/)?.[0] || ''
    const sanitized = rawText.trim()
      ? `${leading}${sanitizeLogText(rawText, { maxChars: rawText.length, secretValues })}${trailing}`
      : rawText
    const suffix = truncated[stream] ? `\n[truncated at ${maxChars} characters]\n` : ''
    fsImpl.writeFileSync(path.resolve(filePath), `${sanitized.slice(0, maxChars)}${suffix}`)
  }
  const flush = () => {
    if (flushed) return { stdoutPath, stderrPath, truncated: { ...truncated } }
    flushed = true
    write(stdoutPath, 'stdout')
    write(stderrPath, 'stderr')
    return { stdoutPath, stderrPath, truncated: { ...truncated } }
  }
  return {
    flush,
    async flushAfterDrain({ timeoutMs = 1000 } = {}) {
      let timer
      await Promise.race([
        childClosed,
        new Promise((resolve) => { timer = setTimeout(resolve, timeoutMs) })
      ])
      if (timer) clearTimeout(timer)
      return flush()
    }
  }
}

const sensitiveEnvironmentValues = (env = {}) => Object.entries(env)
  .filter(([key, value]) => /token|secret|api.?key|password|authorization/i.test(key) && typeof value === 'string' && value)
  .map(([, value]) => value)

const observeChildLifecycle = (child) => {
  if (!child || typeof child.once !== 'function') return null
  return new Promise((resolve) => {
    let settled = false
    const settle = (result) => {
      if (settled) return
      settled = true
      resolve(result)
    }
    child.once('error', (error) => settle({ type: 'error', error }))
    child.once('exit', (code, signal) => settle({ type: 'exit', code, signal }))
    child.once('close', (code, signal) => settle({ type: 'close', code, signal }))
  })
}

const createChildLifecycleError = (result, session) => {
  const stdout = session?.stdoutPath ? ` stdout=${path.basename(session.stdoutPath)}` : ''
  const stderr = session?.stderrPath ? ` stderr=${path.basename(session.stderrPath)}` : ''
  if (result?.type === 'error') {
    const message = sanitizeLogText(result.error?.message || String(result.error || 'unknown child error'), {
      maxChars: 2000,
      secretValues: sensitiveEnvironmentValues(session?.env)
    })
    return new Error(`${message}.${stdout}${stderr}`)
  }
  const code = result?.code === undefined ? 'unknown' : result.code
  const signal = result?.signal || 'none'
  return new Error(`Packaged runtime child exited before packaged runtime smoke evidence (code=${code}, signal=${signal}).${stdout}${stderr}`)
}

const cleanupRuntimeSmokeSession = (session, fsImpl = fs) => {
  if (!session?.ownsTempUserDataDir || !session.userDataDir) return
  const rmSyncImpl = fsImpl.rmSync || fs.rmSync
  if (typeof rmSyncImpl !== 'function') return
  try {
    rmSyncImpl(session.userDataDir, { recursive: true, force: true })
  } catch (_) {}
}

const toPosixPath = (value) => String(value || '').split(path.sep).join('/')
const isSafeRelativePath = (value) => {
  const normalized = toPosixPath(String(value || '').trim())
  if (!normalized) return false
  if (normalized.startsWith('/')) return false
  if (/^[A-Za-z]:\//.test(normalized)) return false
  return !normalized.split('/').some((segment) => segment === '..')
}
const createSafeProjectPath = (targetPath, fallback) => {
  const relative = toPosixPath(path.relative(process.cwd(), String(targetPath || '').trim()))
  return isSafeRelativePath(relative) ? relative : fallback
}
const createSafePathValue = (targetPath, fallback) => {
  if (!targetPath) return ''
  const absolutePath = path.resolve(String(targetPath || '').trim())
  return createSafeProjectPath(absolutePath, path.basename(absolutePath) || fallback)
}

const hasText = (value) => String(value || '').trim().length > 0
const sanitizeEvidenceText = (value, maxChars = 2000) => {
  const text = String(value || '')
  if (!text) return ''
  return sanitizeLogText(text, { maxChars })
}

const findCheck = (report, id) => report.checks.find((check) => check.id === id)

const setCheck = (report, id, status, evidence, notes = '') => {
  const check = findCheck(report, id)
  if (!check) throw new Error(`Missing packaged runtime check: ${id}`)
  check.status = status
  check.evidence = sanitizeEvidenceText(evidence)
  check.notes = sanitizeEvidenceText(notes || check.notes || REQUIRED_CHECKS.find((item) => item.id === id)?.label || '')
}

const packById = (evidence, packId) => (Array.isArray(evidence.state?.packs)
  ? evidence.state.packs.find((pack) => pack.id === packId)
  : null)

const createRuntimeCheckEvidence = ({ sessionId, appPath, screenshotPath, desktopPickerSmokeReport = '', state = {} } = {}) => ({
  sessionId: sessionId || '',
  appPath: createSafePathValue(appPath, DEFAULT_APP_PATH_LABEL),
  screenshotPath: createSafePathValue(screenshotPath, DEFAULT_SCREENSHOT_LABEL),
  desktopPickerSmokeReport: createSafePathValue(desktopPickerSmokeReport, DEFAULT_PICKER_REPORT_LABEL),
  state: state || {}
})

const loadDesktopPickerSmokeReport = (reportPath, fsImpl = fs, { allowPending = false, expectedReport = null } = {}) => {
  if (!reportPath) return null
  const absolutePath = path.resolve(reportPath)
  if (!fsImpl.existsSync(absolutePath)) {
    throw new Error(`Linked desktop picker smoke report not found: ${absolutePath}`)
  }
  const report = JSON.parse(fsImpl.readFileSync(absolutePath, 'utf-8'))
  const validation = validateDesktopPickerReport(report, { allowPending })
  if (!validation.ok) {
    throw new Error(`Linked desktop picker smoke report is not ready: ${validation.errors.join('; ')}`)
  }
  if (expectedReport && !desktopPickerReportMatchesRuntime(report, expectedReport)) {
    throw new Error('Linked desktop picker smoke report does not match packaged runtime artifact')
  }
  return {
    absolutePath,
    safePath: createSafePathValue(absolutePath, DEFAULT_PICKER_REPORT_LABEL),
    report,
    validation
  }
}

const desktopPickerReportMatchesRuntime = (pickerReport, runtimeReport) => {
  const pickerArtifact = pickerReport?.artifact || {}
  const runtimeArtifact = runtimeReport?.artifact || {}
  const artifactTarget = (artifact) => artifact.appPath || artifact.installer || artifact.zip || ''
  const pickerCommit = pickerReport?.sourceIdentity?.commit
  const runtimeCommit = runtimeReport?.sourceIdentity?.commit
  const sourceMatches = !pickerReport?.sourceIdentity && !runtimeReport?.sourceIdentity
    ? true
    : typeof pickerCommit === 'string' && typeof runtimeCommit === 'string'
      && pickerCommit.toLowerCase() === runtimeCommit.toLowerCase()
  return sourceMatches
    && pickerReport?.platform === runtimeReport?.platform
    && pickerReport?.arch === runtimeReport?.arch
    && String(pickerArtifact.version || '') === String(runtimeArtifact.version || '')
    && String(pickerArtifact.releaseDir || '') === String(runtimeArtifact.releaseDir || '')
    && artifactTarget(pickerArtifact) === artifactTarget(runtimeArtifact)
}

const statusForDesktopPickerChecks = (desktopPickerEvidence, checkIds) => {
  const checks = new Map((desktopPickerEvidence?.report?.checks || []).map((check) => [check.id, check]))
  const required = checkIds.map((id) => checks.get(id))
  if (required.some((check) => !check)) return 'blocked'
  if (required.some((check) => check.status === 'fail')) return 'fail'
  if (required.some((check) => check.status === 'blocked')) return 'blocked'
  if (required.some((check) => check.status !== 'pass')) return 'pending'
  return 'pass'
}

const desktopPickerCheckEvidence = (desktopPickerEvidence, checkIds) => {
  if (!desktopPickerEvidence?.report || !Array.isArray(desktopPickerEvidence.report.checks)) return ''
  const checksById = new Map(desktopPickerEvidence.report.checks.map((check) => [check.id, check]))
  return checkIds
    .map((checkId) => {
      const check = checksById.get(checkId)
      if (check?.status !== 'pass' || !check.evidence) return ''
      return `${checkId}: ${check.evidence}`
    })
    .filter(Boolean)
    .join(' | ')
}

const mergeRuntimeEvidenceIntoReport = (report, evidence) => {
  const merged = JSON.parse(JSON.stringify(report))
  const screenshot = evidence.screenshotPath ? createSafePathValue(evidence.screenshotPath, DEFAULT_SCREENSHOT_LABEL) : ''
  const session = evidence.sessionId ? `session ${evidence.sessionId}` : 'packaged runtime smoke session'
  const prefix = `${session}${evidence.appPath ? ` for ${evidence.appPath}` : ''}`
  const state = evidence.state || {}
  const renderer = state.renderer || {}
  const windowState = state.window || {}
  const bubbleChat = renderer.bubbleChat || {}
  const legacyInlineBubble = renderer.legacyInlineBubble || {}
  const bubbleScreenshot = bubbleChat.screenshotPath
    ? createSafePathValue(bubbleChat.screenshotPath, DEFAULT_BUBBLE_SCREENSHOT_LABEL)
    : ''
  const bubbleItems = Array.isArray(bubbleChat.items) ? bubbleChat.items : []
  const hasRenderedBubbleItem = bubbleItems.some((item) => hasText(item?.text))
  const floatingBubbleVisible = Boolean(
    bubbleChat.visible
    && bubbleChat.hasWindow
    && renderer.sprite?.visible
    && legacyInlineBubble.visible !== true
    && hasRenderedBubbleItem
  )

  if (!merged.linkedEvidence || typeof merged.linkedEvidence !== 'object') merged.linkedEvidence = {}
  if (!Array.isArray(merged.linkedEvidence.screenshots)) merged.linkedEvidence.screenshots = []
  if (screenshot && !merged.linkedEvidence.screenshots.includes(screenshot)) merged.linkedEvidence.screenshots.push(screenshot)
  if (bubbleScreenshot && !merged.linkedEvidence.screenshots.includes(bubbleScreenshot)) merged.linkedEvidence.screenshots.push(bubbleScreenshot)
  if (evidence.desktopPickerSmokeReport) merged.linkedEvidence.desktopPickerSmokeReport = evidence.desktopPickerSmokeReport

  setCheck(
    merged,
    'packaged-launch',
    state.launch?.ok ? 'pass' : 'fail',
    state.launch?.ok ? `${prefix}; launched with pid ${state.launch.pid}` : '',
    state.launch?.ok ? 'Packaged app launched under runtime smoke mode.' : 'Packaged app did not report a successful launch.'
  )
  setCheck(
    merged,
    'pet-window-created',
    windowState.ok && windowState.visible ? 'pass' : 'fail',
    windowState.ok ? `Pet BrowserWindow visible=${Boolean(windowState.visible)} bounds=${JSON.stringify(windowState.bounds || {})}` : '',
    windowState.ok ? 'Main process observed the packaged pet window.' : 'No usable pet BrowserWindow was observed.'
  )
  setCheck(
    merged,
    'transparent-background',
    windowState.transparent && renderer.transparentBackground === true ? 'pass' : 'fail',
    windowState.transparent && renderer.transparentBackground === true ? `Window configured transparent; renderer background body=${renderer.bodyBackground || ''}, html=${renderer.htmlBackground || ''}${screenshot ? `; screenshot=${screenshot}` : ''}` : '',
    windowState.transparent && renderer.transparentBackground === true ? 'Transparent window and renderer backgrounds were checked.' : 'Transparent window or renderer background evidence is missing.'
  )
  setCheck(
    merged,
    'sprite-visible',
    renderer.sprite?.visible ? 'pass' : 'fail',
    renderer.sprite?.visible ? `Sprite visible ${renderer.sprite.width}x${renderer.sprite.height}; background=${renderer.sprite.backgroundImage || ''}${screenshot ? `; screenshot=${screenshot}` : ''}` : '',
    renderer.sprite?.visible ? 'Renderer reported a visible sprite with a non-empty background image.' : 'Renderer did not report a visible sprite.'
  )
  setCheck(
    merged,
    'speech-bubble-rendered',
    floatingBubbleVisible ? 'pass' : 'fail',
    floatingBubbleVisible
      ? `Floating bubble chat visible with text=${JSON.stringify(bubbleChat.text || '')}; items=${JSON.stringify(bubbleItems)}; noticeCount=${Number(bubbleChat.noticeCount || 0)}; dialogueCount=${Number(bubbleChat.dialogueCount || 0)}; spriteVisible=${Boolean(renderer.sprite?.visible)}; legacyInlinePresent=${Boolean(legacyInlineBubble.present)}; legacyInlineVisible=${Boolean(legacyInlineBubble.visible)}${screenshot ? `; petScreenshot=${screenshot}` : ''}${bubbleScreenshot ? `; bubbleScreenshot=${bubbleScreenshot}` : ''}`
      : '',
    floatingBubbleVisible
      ? 'Floating bubble chat rendered item content while the old inline pet bubble stayed hidden.'
      : 'Floating bubble chat evidence is missing rendered items, a visible popup window, or the old inline bubble is still visible.'
  )
  setCheck(
    merged,
    'default-action-playback',
    renderer.action?.advanced ? 'pass' : 'fail',
    hasText(renderer.action?.requested) || hasText(renderer.action?.current) ? `Requested action=${renderer.action.requested || ''}; current=${renderer.action.current || ''}; frameAdvanced=${Boolean(renderer.action.advanced)}` : '',
    renderer.action?.advanced ? 'Renderer frame position advanced during smoke run.' : 'Renderer reported an action but frame advancement could not be proven.'
  )

  for (const packId of ['legacy-cat', 'doro', 'duodong', 'chispa']) {
    const pack = packById(evidence, packId)
    setCheck(
      merged,
      `pack-switch-${packId}`,
      pack?.ok ? 'pass' : 'fail',
      pack?.ok ? `Pack ${packId} activated with ${pack.actionCount} actions; default=${pack.defaultAction || ''}; spriteVisible=${Boolean(pack.spriteVisible)}` : '',
      pack?.ok ? `Built-in pack ${packId} rendered in the packaged app.` : (pack?.error || `Built-in pack ${packId} did not render.`)
    )
  }

  const pluginPicker = state.pluginPicker || {}
  const petPicker = state.petPicker || {}
  const invalidPackage = state.invalidPackage || {}
  setCheck(
    merged,
    'plugin-picker-evidence-linked',
    pluginPicker.status || (evidence.desktopPickerSmokeReport ? 'pass' : 'pending'),
    pluginPicker.evidence || (evidence.desktopPickerSmokeReport ? `Linked desktop picker smoke report: ${evidence.desktopPickerSmokeReport}` : ''),
    pluginPicker.notes || 'Native plugin picker evidence must come from a paired desktop picker smoke report.'
  )
  setCheck(
    merged,
    'pet-picker-evidence-linked',
    petPicker.status || (evidence.desktopPickerSmokeReport ? 'pass' : 'pending'),
    petPicker.evidence || (evidence.desktopPickerSmokeReport ? `Linked desktop picker smoke report: ${evidence.desktopPickerSmokeReport}` : ''),
    petPicker.notes || 'Native pet pack picker evidence must come from a paired desktop picker smoke report.'
  )
  setCheck(
    merged,
    'invalid-package-feedback',
    invalidPackage.status || 'blocked',
    invalidPackage.evidence || '',
    invalidPackage.notes || 'Invalid-package feedback requires a paired picker smoke report or manual packaged-app evidence.'
  )
  setCheck(
    merged,
    'state-after-runtime-smoke',
    state.finalState?.ok ? 'pass' : 'fail',
    state.finalState?.ok ? `Final state ok; activePackId=${state.finalState.activePackId || ''}` : '',
    state.finalState?.ok ? 'Runtime smoke restored a stable active pet pack.' : (state.finalState?.error || 'Runtime final state was not stable.')
  )

  return merged
}

const applyDesktopPickerEvidence = (runtimeEvidence, desktopPickerEvidence) => {
  if (!desktopPickerEvidence) return runtimeEvidence
  return {
    ...runtimeEvidence,
    desktopPickerSmokeReport: desktopPickerEvidence.safePath,
    state: {
      ...runtimeEvidence.state,
      pluginPicker: {
        status: statusForDesktopPickerChecks(desktopPickerEvidence, ['plugin-picker-cancel', 'plugin-picker-zip-review']),
        evidence: desktopPickerCheckEvidence(desktopPickerEvidence, [
          'plugin-picker-cancel',
          'plugin-picker-zip-review',
          'plugin-install-disabled'
        ]) || `Linked ready desktop picker smoke report: ${desktopPickerEvidence.safePath}`
      },
      petPicker: {
        status: statusForDesktopPickerChecks(desktopPickerEvidence, ['pet-pack-picker-cancel', 'action-frame-picker-cancel', 'state-after-picker-smoke']),
        evidence: desktopPickerCheckEvidence(desktopPickerEvidence, [
          'pet-pack-picker-cancel',
          'action-frame-picker-cancel',
          'state-after-picker-smoke'
        ]) || `Linked ready desktop picker smoke report: ${desktopPickerEvidence.safePath}`
      },
      invalidPackage: {
        status: statusForDesktopPickerChecks(desktopPickerEvidence, ['invalid-package-feedback']),
        evidence: desktopPickerCheckEvidence(desktopPickerEvidence, [
          'invalid-package-feedback'
        ]) || `Linked ready desktop picker smoke report: ${desktopPickerEvidence.safePath}`
      }
    }
  }
}

const sleep = (ms, signal) => new Promise((resolve, reject) => {
  if (signal?.aborted) {
    const error = new Error('Operation aborted')
    error.name = 'AbortError'
    reject(error)
    return
  }
  const timer = setTimeout(() => {
    signal?.removeEventListener?.('abort', abort)
    resolve()
  }, ms)
  const abort = () => {
    clearTimeout(timer)
    signal?.removeEventListener?.('abort', abort)
    const error = new Error('Operation aborted')
    error.name = 'AbortError'
    reject(error)
  }
  signal?.addEventListener?.('abort', abort, { once: true })
})

const waitForEvidenceFile = async (filePath, timeoutMs = DEFAULT_TIMEOUT_MS, fsImpl = fs, diagnostics = {}) => {
  const startedAt = Date.now()
  while (Date.now() - startedAt < timeoutMs) {
    if (fsImpl.existsSync(filePath)) return JSON.parse(fsImpl.readFileSync(filePath, 'utf-8'))
    await sleep(250, diagnostics.signal)
  }
  const stdout = diagnostics.stdoutPath ? ` stdout=${path.basename(diagnostics.stdoutPath)}` : ''
  const stderr = diagnostics.stderrPath ? ` stderr=${path.basename(diagnostics.stderrPath)}` : ''
  throw new Error(`Timed out waiting for packaged runtime smoke evidence: ${path.basename(filePath)}.${stdout}${stderr}`)
}

const resolveMacExecutable = (appPath) => {
  const absoluteAppPath = path.resolve(appPath)
  if (!/\.app$/i.test(absoluteAppPath)) return absoluteAppPath
  const plistPath = path.join(absoluteAppPath, 'Contents', 'Info.plist')
  let executableName = 'OpenPet'
  if (fs.existsSync(plistPath)) {
    try {
      const output = execFileSync('/usr/libexec/PlistBuddy', ['-c', 'Print :CFBundleExecutable', plistPath], { encoding: 'utf-8' }).trim()
      if (output) executableName = output
    } catch (_) {}
  }
  return path.join(absoluteAppPath, 'Contents', 'MacOS', executableName)
}

const discoverAppPath = (report) => {
  const releaseDir = report.artifact?.releaseDir || DEFAULT_RELEASE_DIR
  const artifactPath = report.artifact?.appPath || report.artifact?.installer || ''
  if (!artifactPath) throw new Error('No packaged app artifact discovered; pass --app explicitly')
  return path.resolve(releaseDir, artifactPath)
}

const runPackagedRuntimeSmoke = async ({
  appPath = '',
  releaseDir = DEFAULT_RELEASE_DIR,
  outputDir = DEFAULT_OUTPUT_DIR,
  reportOutput = '',
  desktopPickerSmokeReport = '',
  sourceBranch = '',
  sourceCommit = '',
  timeoutMs = DEFAULT_TIMEOUT_MS,
  allowPendingPicker = false,
  allowAnyPlatform = false,
  spawnImpl = spawn,
  fsImpl = fs,
  now = () => new Date(),
  platform = process.platform,
  arch = process.arch,
  env = process.env,
  mkdtempSyncImpl
} = {}) => {
  const baseReport = createPackagedRuntimeSmokeReport({ releaseDir, platform, arch, allowAnyPlatform, sourceBranch, sourceCommit })
  const resolvedAppPath = appPath ? path.resolve(appPath) : discoverAppPath(baseReport)
  const session = createRuntimeSmokeSession({
    appPath: resolvedAppPath,
    outputDir,
    platform,
    arch,
    now,
    env,
    fsImpl,
    mkdtempSyncImpl
  })
  let child = null
  let transcriptCapture = null
  try {
    fsImpl.mkdirSync(session.sessionDir, { recursive: true })

    const executable = platform === 'darwin' ? resolveMacExecutable(resolvedAppPath) : resolvedAppPath
    if (!fsImpl.existsSync(executable)) throw new Error(`Packaged app executable not found: ${executable}`)

    const desktopPickerEvidence = desktopPickerSmokeReport
      ? loadDesktopPickerSmokeReport(desktopPickerSmokeReport, fsImpl, {
        allowPending: allowPendingPicker,
        expectedReport: baseReport
      })
      : null
    try {
      child = spawnImpl(executable, [], {
        env: session.env,
        stdio: ['ignore', 'pipe', 'pipe'],
        detached: false
      })
    } catch (error) {
      const stdout = path.basename(session.stdoutPath)
      const stderr = path.basename(session.stderrPath)
      fsImpl.writeFileSync(session.stdoutPath, '')
      fsImpl.writeFileSync(session.stderrPath, '')
      const message = sanitizeLogText(error?.message || String(error), {
        maxChars: 2000,
        secretValues: sensitiveEnvironmentValues(session.env)
      })
      throw new Error(`${message}. stdout=${stdout} stderr=${stderr}`)
    }
    transcriptCapture = createChildTranscriptCapture({
      child,
      stdoutPath: session.stdoutPath,
      stderrPath: session.stderrPath,
      fsImpl,
      secretValues: sensitiveEnvironmentValues(session.env)
    })
    const childLifecycle = observeChildLifecycle(child)
    const waitController = childLifecycle ? new AbortController() : null
    let settled = false
    const evidencePromise = waitForEvidenceFile(session.evidencePath, timeoutMs, fsImpl, {
      stdoutPath: session.stdoutPath,
      stderrPath: session.stderrPath,
      signal: waitController?.signal
    }).finally(() => {
      settled = true
    })
    const evidence = childLifecycle
      ? await Promise.race([
        evidencePromise,
        childLifecycle.then((result) => {
          if (settled) return null
          settled = true
          waitController.abort()
          if (fsImpl.existsSync(session.evidencePath)) {
            return JSON.parse(fsImpl.readFileSync(session.evidencePath, 'utf-8'))
          }
          throw createChildLifecycleError(result, session)
        })
      ])
      : await evidencePromise
    settled = true
    const runtimeEvidence = createRuntimeCheckEvidence({
      sessionId: session.sessionId,
      appPath: resolvedAppPath,
      screenshotPath: evidence.screenshotPath || session.screenshotPath,
      desktopPickerSmokeReport: desktopPickerEvidence?.safePath || '',
      state: evidence.state || {}
    })
    const merged = mergeRuntimeEvidenceIntoReport(baseReport, applyDesktopPickerEvidence(runtimeEvidence, desktopPickerEvidence))
    const reportPath = reportOutput || path.join(session.sessionDir, 'packaged-runtime-smoke-report.json')
    writeReport({ report: merged, outputPath: reportPath, fsImpl })
    const validation = validateReport(merged, { allowPending: allowPendingPicker })
    if (!validation.ok) {
      throw new Error(`Packaged runtime smoke report did not validate: ${validation.errors.join('; ')}`)
    }
    return { session, evidence, report: merged, reportPath, validation }
  } finally {
    if (
      child?.pid
      && typeof child.kill === 'function'
      && child.exitCode == null
      && child.signalCode == null
    ) child.kill()
    if (transcriptCapture?.flushAfterDrain) await transcriptCapture.flushAfterDrain()
    else transcriptCapture?.flush?.()
    cleanupRuntimeSmokeSession(session, fsImpl)
  }
}

const main = async () => {
  const options = parseArgs(process.argv.slice(2))
  if (options.help) {
    console.log(usage())
    return
  }
  const result = await runPackagedRuntimeSmoke(options)
  console.log(`Packaged runtime smoke report: ${result.reportPath}`)
  console.log(`Evidence session: ${result.session.sessionDir}`)
  console.log(`Checks: ${result.validation.summary.passed}/${result.validation.summary.total} passed`)
}

if (require.main === module) {
  main().catch((error) => {
    console.error(error.message || error)
    process.exit(1)
  })
}

module.exports = {
  createRuntimeCheckEvidence,
  createRuntimeSmokeSession,
  createChildTranscriptCapture,
  cleanupRuntimeSmokeSession,
  mergeRuntimeEvidenceIntoReport,
  parseArgs,
  runPackagedRuntimeSmoke,
  loadDesktopPickerSmokeReport,
  desktopPickerReportMatchesRuntime,
  statusForDesktopPickerChecks,
  applyDesktopPickerEvidence,
  desktopPickerCheckEvidence,
  waitForEvidenceFile
}
