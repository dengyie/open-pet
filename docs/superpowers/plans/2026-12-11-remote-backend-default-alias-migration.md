# Remote Backend Default Alias Migration Implementation Plan

> **For agentic workers:** Execute this plan task-by-task in this session. Steps use checkbox syntax for tracking. The active queue remains [`TODO.md`](../../TODO.md).

**Goal:** Remove the decommissioned `gz-cvm` host from new-install defaults, runtime fallbacks, and saved legacy settings, requiring an explicit SSH alias before remote Backend connection.

**Architecture:** Keep SSH alias configuration in the existing `localHttp` settings contract. New installs and incomplete configurations use an empty alias; settings loaded from the retired `gz-cvm` value migrate to empty while preserving other settings and all other aliases. Service save rejects remote mode without an explicit alias, and the Control Center shows the existing example placeholder.

**Tech Stack:** Electron main-process CommonJS, React/TypeScript Control Center, shared runtime adapters, Node native test runner.

## Global Constraints

- Keep the primary `main` worktree protected and make changes on the current feature branch.
- Preserve all non-retired SSH aliases and unrelated user settings.
- Keep remote Backend listeners and SSH forwarding loopback-bound.
- Keep credentials out of settings and renderer state.
- Do not modify `cat_anime/` material structure.
- Use UTF-8 without a BOM.

---

### Task 1: Migrate persisted settings and UI defaults

**Files:**
- Modify: `apps/desktop/src/services/settings.js`
- Modify: `apps/control-center/src/lib/defaults.ts`
- Modify: `packages/shared/runtime/adapters/plugins-catalog-service-adapters.cjs`
- Test: `tests/services/settings-cursor.test.js`
- Test: `tests/control-center/defaults-service-status.test.js`
- Test: `tests/main/control-center-adapters.test.js`

**Interfaces:**
- Consumes: persisted `settings.localHttp.sshAlias` and current Service status payloads.
- Produces: an empty default alias; `mergeSettings()` trims custom aliases and converts the exact retired alias `gz-cvm` to empty; Control Center status normalization preserves empty/missing alias as empty.

- [x] **Step 1: Add normalization regressions**

  Add this test to `tests/services/settings-cursor.test.js`:

  ```js
  test('remote SSH alias defaults to unconfigured and migrates the retired alias', () => {
    assert.equal(defaultSettings.localHttp.sshAlias, '')
    assert.equal(mergeSettings({ localHttp: { backendMode: 'remote', sshAlias: 'gz-cvm' } }).localHttp.sshAlias, '')
    assert.equal(mergeSettings({ localHttp: { backendMode: 'remote', sshAlias: '  resident-host  ' } }).localHttp.sshAlias, 'resident-host')
    assert.equal(mergeSettings({ localHttp: { enabled: true, port: 8341, sshAlias: 'gz-cvm' } }).localHttp.enabled, true)
    assert.equal(mergeSettings({ localHttp: { enabled: true, port: 8341, sshAlias: 'gz-cvm' } }).localHttp.port, 8341)
  })
  ```

  In `tests/control-center/defaults-service-status.test.js`, change the configured alias fixture and expected value to `resident-host`, then add:

  ```js
  test('cloneServiceStatus leaves a missing remote SSH alias unconfigured', async () => {
    const { cloneServiceStatus } = await import('../../apps/control-center/src/lib/defaults.ts')
    assert.equal(cloneServiceStatus({ config: { backendMode: 'remote' } }).config.sshAlias, '')
  })
  ```

  In `tests/main/control-center-adapters.test.js`, use its existing service-status adapter fixture to assert that a config with `backendMode: 'remote'` and no `sshAlias` produces `config.sshAlias === ''`.

- [x] **Step 2: Run the focused tests and confirm the new assertions fail**

  Run:

  ```bash
  node --test tests/services/settings-cursor.test.js tests/control-center/defaults-service-status.test.js
  ```

  Expected before implementation: failures show the old `gz-cvm` default and fallback.

- [x] **Step 3: Implement empty defaults and legacy migration**

  Add this helper after `isPlainObject()` in `apps/desktop/src/services/settings.js`:

  ```js
  const normalizeRemoteSshAlias = (value, fallback = '') => {
    const alias = typeof value === 'string' ? value.trim() : fallback
    return alias === 'gz-cvm' ? '' : alias
  }
  ```

  Set the Shell default to `sshAlias: ''`, and set `mergeSettings().localHttp.sshAlias` to `normalizeRemoteSshAlias(settings.localHttp?.sshAlias, defaultSettings.localHttp.sshAlias)`. Set `defaultServiceStatus.config.sshAlias` to `''`. In `createLocalHttpConfigView()`, return `config.sshAlias` when it is a string and `''` otherwise. In the shared runtime adapter, change its missing-alias fallback to `''`.

- [x] **Step 4: Re-run focused tests**

  Run:

  ```bash
  node --test tests/services/settings-cursor.test.js tests/control-center/defaults-service-status.test.js
  ```

  Expected: all tests pass, including preservation of a non-retired configured alias.

### Task 2: Remove connection-time alias fallbacks and require explicit remote configuration

**Files:**
- Modify: `apps/desktop/src/services/bootstrap/create-openpet-runtime.js`
- Modify: `apps/desktop/src/ipc/register-service-ipc.js`
- Modify: `packages/shared/runtime/adapters/plugins-catalog-service-adapters.cjs`
- Modify: `apps/control-center/src/lib/defaults.ts`
- Test: `tests/main/remote-service-ipc.test.js`
- Test: `tests/control-center/defaults-service-status.test.js`

**Interfaces:**
- Consumes: a saved Service config and the selected Backend mode.
- Produces: remote mode accepts a validated non-empty `sshAlias`; omitted/empty aliases never acquire an implicit host; local mode can keep an unconfigured alias.

- [x] **Step 1: Add service-save regressions**

  Add these cases to `tests/main/remote-service-ipc.test.js`, adapting only the fixture construction to its existing `createHarness()`:

  ```js
  test('remote mode requires an explicit SSH alias', async () => {
    const harness = createHarness({ localHttp: { enabled: false, host: '127.0.0.1', port: 0, token: 'local-token', backendMode: 'local', sshAlias: '', backendPort: 48330 } })
    await assert.rejects(harness.handlers.get(IPC.SERVICE_SAVE_CONFIG)(null, { backendMode: 'remote', sshAlias: '' }), /remote Backend SSH alias is required/)
    assert.equal(harness.getSettings().localHttp.backendMode, 'local')
    assert.deepEqual(harness.transitions, [])
    assert.deepEqual(harness.requests, [])
  })

  test('legacy retired alias is cleared when saving a local service config', async () => {
    const harness = createHarness({ localHttp: { enabled: false, host: '127.0.0.1', port: 0, token: 'local-token', backendMode: 'local', sshAlias: 'gz-cvm', backendPort: 48330 } })
    await harness.handlers.get(IPC.SERVICE_SAVE_CONFIG)(null, { enabled: false, backendMode: 'local' })
    assert.equal(harness.getSettings().localHttp.sshAlias, '')
    assert.equal(harness.getSettings().localHttp.backendPort, 48330)
  })

  test('a configured live SSH alias remains selected for remote mode', async () => {
    const harness = createHarness({ localHttp: { enabled: false, host: '127.0.0.1', port: 0, token: 'local-token', backendMode: 'local', sshAlias: '', backendPort: 48330 } })
    await harness.handlers.get(IPC.SERVICE_SAVE_CONFIG)(null, { backendMode: 'remote', sshAlias: 'resident-host', backendPort: 48330 })
    assert.equal(harness.getSettings().localHttp.sshAlias, 'resident-host')
    assert.deepEqual(harness.transitions, ['stop', 'start'])
  })
  ```

- [x] **Step 2: Run the focused IPC test and confirm the new assertions fail**

  Run:

  ```bash
  node --test tests/main/remote-service-ipc.test.js
  ```

  Expected before implementation: at least the empty-alias and legacy-migration assertions fail because IPC currently falls back to `gz-cvm`.

- [x] **Step 3: Remove stale runtime fallback and validate remote mode**

  In `create-openpet-runtime.js`, pass the configured alias through without `|| 'gz-cvm'`. In `register-service-ipc.js`, compare a missing current alias with `''`; derive the candidate from an explicit string input or, when omitted, from the current setting; trim it; and map an inherited `gz-cvm` value to empty. If remote mode has an empty candidate, throw `TypeError('remote Backend SSH alias is required')` before restart or persistence. Keep `validateAlias()` for non-empty values, including an explicitly entered alias. Change missing-alias fallbacks in the shared runtime and Control Center defaults to `''`.

- [x] **Step 4: Re-run focused tests and search runtime code for defaults**

  Run:

  ```bash
  node --test tests/main/remote-service-ipc.test.js tests/services/settings-cursor.test.js tests/control-center/defaults-service-status.test.js
  rg -n "sshAlias: 'gz-cvm'|\|\| 'gz-cvm'|: 'gz-cvm'" apps packages --glob '!**/*.map'
  ```

  Expected: tests pass; the source search returns no default or connection fallback. The exact legacy value may remain only in the explicit one-time migration and its regressions.

### Task 3: Reconcile active documentation and merge-time checks

**Files:**
- Modify: `docs/TODO.md`
- Modify: `docs/HANDOFF.md`
- Modify: `docs/deployment/openpet-mesh-backend.md`
- Modify: `docs/project-context.json`
- Modify: `tests/docs/current-docs-authority.test.js`

**Interfaces:**
- Consumes: the implementation and focused test results from Tasks 1–2.
- Produces: one closed queue record with the plan link; current docs state that new or migrated settings require an operator-supplied SSH alias.

- [x] **Step 1: Update current project records**

  Remove the retired-alias item from the unresolved P2 queue and record it under closed engineering work with a link to this plan. Update `HANDOFF.md`, the current deployment section, and `project-context.json` to describe empty/unconfigured defaults and explicit alias entry. Keep the historical deployment records and evidence paths unchanged.

- [x] **Step 2: Update documentation authority assertions**

  In `tests/docs/current-docs-authority.test.js`, assert the current deployment instructions require a live SSH alias to be entered explicitly and no longer assert that the application still defaults to `gz-cvm`. Preserve assertions that identify `gz-cvm` as a decommissioned historical host.

- [x] **Step 3: Run the change validation**

  Run:

  ```bash
  node --test tests/main/remote-service-ipc.test.js tests/services/settings-cursor.test.js tests/control-center/defaults-service-status.test.js tests/docs/current-docs-authority.test.js tests/scripts/check-docs-drift.test.js
  npm run check:docs-drift
  npm run check:node
  git diff --check
  ```

  Expected: all focused tests and documentation checks pass; the runtime source search has no implicit retired-host default. Inspect the final diff and confirm the `main` worktree remains unchanged.

## Follow-on acceptance still tracked in `TODO.md`

This plan closes only the remote SSH default migration. Packaged resident attachment, macOS packaged runtime/picker acceptance, Windows picker and plugin-cleanup observations, and conditional real-account or human artwork evidence remain separate queue items and require their actual target environment or human observation.
