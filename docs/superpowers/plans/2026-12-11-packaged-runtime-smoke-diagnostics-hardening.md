# Packaged Runtime Smoke Diagnostics Hardening Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:executing-plans to implement this plan task-by-task with verification checkpoints.

**Goal:** Make packaged runtime smoke failures deterministic and diagnosable while keeping evidence and documentation honest about inconclusive startup observations.

**Architecture:** Keep the CLI runner responsible for child-process lifecycle and bounded transcript evidence. Treat child `error`, early exit, timeout, and successful evidence as distinct terminal outcomes; wait for ChildProcess `close` after stdio streams close, then write diagnostics and clean up. Keep the Electron-side evidence producer and report schema unchanged. Update release guidance after behavior and tests are verified.

**Tech Stack:** Node.js native test runner, `child_process.spawn`, Electron packaged runtime, JSON evidence reports, Markdown documentation.

## Global Constraints

- Preserve the protected primary worktree and do all edits in the isolated branch.
- Do not modify `cat_anime/` material structure.
- Do not download or install any single software/binary file over 10 MB without explicit approval.
- Keep credentials, tokens, private paths, and raw provider data out of logs and evidence.
- A timeout without packaged evidence remains an inconclusive startup observation; it must not be reported as a runtime pass.
- Rebase onto the latest `origin/main` before merging or pushing the final branch.
- Run focused tests, `npm run test:tools`, `npm run check:docs-drift`, `npm run check:api-contract`, and `npm run check:channel-retirement` before claiming completion.

---

### Task 1: Establish the runner lifecycle contract with failing tests

**Files:**
- Modify: `tests/release/packaged-runtime-smoke-capture.test.js`
- Inspect: `scripts/run-packaged-runtime-smoke.js`

**Interfaces:**
- `runPackagedRuntimeSmoke(options)` must reject promptly when the spawned child emits `error` or exits before evidence is written, and must cancel the losing evidence poll.
- A timeout or terminal child error must leave the bounded stdout/stderr files present after the returned rejection settles.
- Transcripts and launch errors must redact known credential formats, exact values from sensitive environment variables, and local private paths.
- Existing fake children without stream objects remain supported.

- [x] **Step 1: Add a fake child helper with EventEmitter streams and terminal events.**

```js
const { EventEmitter } = require('node:events')

const createFakeChild = ({ pid = 4321 } = {}) => {
  const child = new EventEmitter()
  child.pid = pid
  child.exitCode = null
  child.signalCode = null
  child.stdout = new EventEmitter()
  child.stderr = new EventEmitter()
  child.close = (code = 0, signal = null) => {
    child.exitCode = code
    child.signalCode = signal
    child.emit('close', code, signal)
  }
  child.kill = () => {
    if (child.exitCode !== null || child.signalCode !== null) return false
    child.stdout.emit('data', 'late stdout')
    child.stderr.emit('data', 'late stderr')
    child.close(null, 'SIGTERM')
    return true
  }
  return child
}
```

- [x] **Step 2: Add a test proving early child error rejects with transcript paths and flushes streams.**

```js
test('runPackagedRuntimeSmoke rejects child error and preserves drained transcripts', async () => {
  const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'openpet-runtime-child-error-'))
  const releaseDir = createReleaseDir()
  const appPath = path.join(releaseDir, 'mac-arm64', 'OpenPet.app')
  const executablePath = path.join(appPath, 'Contents', 'MacOS', 'OpenPet')
  fs.mkdirSync(path.dirname(executablePath), { recursive: true })
  fs.writeFileSync(executablePath, '#!/bin/sh\n')
  const child = createFakeChild()
  const spawnImpl = () => {
    queueMicrotask(() => {
      child.stderr.emit('data', 'startup failure')
      child.emit('error', new Error('spawn failed'))
    })
    return child
  }

  await assert.rejects(
    () => require('../../scripts/run-packaged-runtime-smoke').runPackagedRuntimeSmoke({
      appPath,
      releaseDir,
      outputDir: tempDir,
      timeoutMs: 1000,
      platform: 'darwin',
      arch: 'arm64',
      allowAnyPlatform: true,
      spawnImpl,
      now: () => new Date('2026-12-11T06:00:00.000Z')
    }),
    /spawn failed.*stdout=.*packaged-runtime-stdout\.txt.*stderr=.*packaged-runtime-stderr\.txt/s
  )

  const sessionDir = path.join(tempDir, '2026-12-11T06-00-00-000Z-darwin-arm64')
  assert.match(fs.readFileSync(path.join(sessionDir, 'packaged-runtime-stderr.txt'), 'utf8'), /startup failure/)
})
```

- [x] **Step 3: Add a test proving early close rejects before the full timeout.**

```js
test('runPackagedRuntimeSmoke rejects an exited child before evidence timeout', async () => {
  const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'openpet-runtime-child-exit-'))
  const releaseDir = createReleaseDir()
  const appPath = path.join(releaseDir, 'mac-arm64', 'OpenPet.app')
  const executablePath = path.join(appPath, 'Contents', 'MacOS', 'OpenPet')
  fs.mkdirSync(path.dirname(executablePath), { recursive: true })
  fs.writeFileSync(executablePath, '#!/bin/sh\n')
  const child = createFakeChild()
  const started = Date.now()
  const spawnImpl = () => {
    queueMicrotask(() => child.close(1, null))
    return child
  }

  await assert.rejects(
    () => require('../../scripts/run-packaged-runtime-smoke').runPackagedRuntimeSmoke({
      appPath,
      releaseDir,
      outputDir: tempDir,
      timeoutMs: 1000,
      platform: 'darwin',
      arch: 'arm64',
      allowAnyPlatform: true,
      spawnImpl,
      now: () => new Date('2026-12-11T06:01:00.000Z')
    }),
    /exited before packaged runtime smoke evidence/
  )
  assert.ok(Date.now() - started < 900)
})
```

- [x] **Step 4: Run the focused test file and confirm the new tests fail for the lifecycle reason.**

Run: `node --test tests/release/packaged-runtime-smoke-capture.test.js`
Expected: the two new lifecycle tests fail because the current runner waits for timeout and flushes before stream drain.

### Task 2: Implement deterministic child lifecycle and transcript draining

**Files:**
- Modify: `scripts/run-packaged-runtime-smoke.js`
- Test: `tests/release/packaged-runtime-smoke-capture.test.js`

**Interfaces:**
- `observeChildLifecycle(child)` returns `null` for minimal fake children; otherwise it resolves once with `{ type: 'error', error }`, `{ type: 'exit', code, signal }`, or `{ type: 'close', code, signal }`.
- `createChildTranscriptCapture()` retains synchronous `flush()` for direct tests and adds `flushAfterDrain()` for runner cleanup. It buffers bounded raw output, redacts the combined text, then writes the transcript.
- `runPackagedRuntimeSmoke()` races evidence polling against child lifecycle, cancels the losing poll, and includes stable transcript basenames on launch failures.

- [x] **Step 1: Add a small child lifecycle observer.**

```js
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
```

Use the observer as a race against `waitForEvidenceFile`, cancel the losing poll, and ensure a fake child with no event methods does not block.

- [x] **Step 2: Make transcript capture drain before writing.**

Wait for ChildProcess `close`, which Node emits after stdio streams close. Use a bounded fallback for fake children without lifecycle events. Keep the 64 KiB character bound and write the truncation marker once. Do not remove the existing explicit-profile ownership rule.

- [x] **Step 3: Preserve error category and diagnostic paths.**

Wrap timeout, child error, and early exit failures with `stdout=<basename>` and `stderr=<basename>` suffixes. In `finally`, terminate a child whose exit status is still unset, await transcript drain, then flush and remove only runner-owned temporary profile directories.

- [x] **Step 4: Run the focused tests and confirm all lifecycle tests pass.**

Run: `node --test tests/release/packaged-runtime-smoke-capture.test.js`
Expected: all tests pass, including child error, early exit, timeout diagnostics, profile isolation, report merging, and picker mapping.

### Task 3: Add a regression for evidence/close races and fake-child compatibility

**Files:**
- Modify: `tests/release/packaged-runtime-smoke-capture.test.js`
- Modify: `scripts/run-packaged-runtime-smoke.js` only if required by the test

- [x] **Step 1: Add a fake child that emits evidence, then close, while stdout arrives on the next tick.**

Assert that the run succeeds and the transcript includes stdout/stderr emitted immediately before `close`. Keep the fake report structurally valid and use the existing picker fixture helpers.

- [x] **Step 2: Add a fake child with `{ pid, kill }` only.**

Assert the existing report-merge test still passes without requiring `.stdout`, `.stderr`, `.once`, or `.on`.

- [x] **Step 3: Run focused tests and `git diff --check`.**

Run: `node --test tests/release/packaged-runtime-smoke-capture.test.js && git diff --check`
Expected: zero failures and no whitespace errors.

- [x] **Step 4: Add sensitive-output and timer cleanup coverage.**

Add a transcript capture case with an exact `OPENPET_HOST_SESSION_TOKEN` value and a private `/Users/...` path; assert neither raw value survives. Confirm early-exit tests return promptly and do not keep the process alive for the evidence timeout.

### Task 4: Reconcile operational documentation and active TODOs

**Files:**
- Modify: `docs/release-checklist.md`
- Modify: `docs/HANDOFF.md`
- Modify: `docs/TODO.md`
- Modify: `docs/project-context.json` if the documented runner behavior changes
- Test: `tests/docs/current-docs-authority.test.js` only if its expected baseline metadata must change

- [x] **Step 1: Document terminal outcome and redaction semantics.**

State that child spawn errors and early exits fail the runner with drained bounded transcripts; known credentials, sensitive environment values, and private paths are redacted. Timeout without evidence remains inconclusive and still records transcript paths. A successful packaged report requires a real evidence file and all required checks; diagnostics alone never promote readiness.

- [x] **Step 2: Add the resident Desktop-to-Backend attach acceptance packet to the active queue.**

List the exact observations required: accepted credential, rejected credential, remote alias, host health, session handshake, API authorization, Shell reverse-channel request, and token non-disclosure in logs/evidence/renderer. Keep host health separate from Desktop attach acceptance.

- [x] **Step 3: Verify documentation truth.**

Run: `npm run check:docs-drift`
Expected: all authority, baseline, and active-queue checks pass.

### Task 5: Full verification and integration handoff

**Files:**
- No additional files unless verification exposes a reproducible defect.

- [x] **Step 1: Run focused and contract checks.**

Run: `node --test tests/release/packaged-runtime-smoke-capture.test.js tests/docs/current-docs-authority.test.js`
Run: `npm run check:api-contract`
Run: `npm run check:channel-retirement`
Run: `npm run check:docs-drift`

- [x] **Step 2: Run tooling tests.**

Run: `npm run test:tools`
Observed: 683 tests passed; three Electron-dependent files were cancelled while setup attempted to download Electron. The test process was stopped under the repository's >10 MB approval rule; no Electron `dist` was present afterward.

- [x] **Step 3: Rebase and inspect the final diff.**

Run: `git fetch origin main` then `git rebase origin/main`, followed by `git status --short --branch`, `git diff --stat origin/main...HEAD`, and `git diff --check`.

- [ ] **Step 4: Commit the verified change.**

```bash
git add scripts/run-packaged-runtime-smoke.js tests/release/packaged-runtime-smoke-capture.test.js docs/release-checklist.md docs/HANDOFF.md docs/TODO.md docs/project-context.json docs/superpowers/plans/2026-12-11-packaged-runtime-smoke-diagnostics-hardening.md
git commit -m "fix(release): harden packaged runtime smoke diagnostics"
```

- [ ] **Step 5: Push the branch and update main only after verification.**

Push the verified commit to the configured GitHub remote, then fast-forward the protected main worktree only if it is still clean and points at the expected main history. Preserve the unrelated dirty primary development worktree.
