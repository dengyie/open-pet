# Creator Cancellation Propagation Implementation Plan

> **Execution record:** Implemented 2026-12-10. This plan records the completed work and verification constraints below.

**Goal:** Preserve client cancellation through Creator dashboard retries and Shell retry/identity-acceptance workflows so cancellation stops provider/command work and prevents post-cancel state mutation.

**Architecture:** The Shell owns workflow request signals. Creator workflow entrypoints pass them into `runExclusively` and `pluginService.runCommand`; the Creator Studio HTTP service also converts dashboard client disconnects into a signal for its repair bridge request. The existing bridge and command runner terminate child/provider work on abort, while `runExclusively` settles the durable run state as canceled.

**Tech Stack:** Electron main-process JavaScript, Node native test runner, AbortController, Creator Studio plugin command runner.

## Global Constraints

- Keep `PetService` authoritative for pet state and action/event flows.
- Keep provider credentials Shell-owned and out of renderer/plugin payloads.
- Preserve Creator run settlement and prevent writes after cancellation.
- Do not modify `cat_anime/` material structure.
- Use Node native tests and attempt the repository's full runtime verification for lifecycle/cancellation changes.

---

### Task 1: Thread signals through Creator workflow entrypoints

**Files:**
- Modify: `apps/desktop/src/services/bootstrap/create-openpet-runtime.js`
- Modify: `apps/desktop/src/services/creator-workflow-service.js`
- Modify: `apps/desktop/src/services/creator-workflow/repair-workflow.js`
- Modify: `apps/desktop/src/services/creator-workflow/identity-acceptance.js`
- Test: `tests/main/bootstrap-openpet-runtime.test.js`
- Test: `tests/services/creator-workflow-service.test.js`

**Interfaces:**
- Consumes: `onCreatorRequest(..., { signal })` from the Shell sidecar message handler.
- Produces: `retryFullPetAction({ runId, actionId, retainedCandidateId, signal })`, `retryFullPetIdentity({ runId, signal })`, and `acceptCreatorIdentity({ ..., signal })` that invoke `runExclusively({ signal })` and `pluginService.runCommand(..., { signal })`.

- [x] **Step 1: Add focused cancellation regressions**

  Extend `tests/services/creator-workflow-service.test.js` with tests that provide an `AbortController`, block the fake `runCommand`, abort it, and assert:

  - retry-action receives the exact signal and returns `state: 'cancelled'` without a completed run result;
  - retry-identity receives the exact signal and returns `state: 'cancelled'`;
  - accept-identity receives the exact signal and returns `state: 'cancelled'`;
  - the fake command observes `signal.aborted` and no post-cancel success mutation is accepted.

- [x] **Step 2: Attempt the focused test before implementation**

  Run:

  ```bash
  node --test tests/services/creator-workflow-service.test.js
  ```

  The test command was attempted, but Node could not load the test because this checkout lacks `sharp`. The pre-implementation red state was therefore not captured; the same test passed after implementation using the existing dependency tree from another OpenPet checkout.

- [x] **Step 3: Pass the Shell signal at the runtime boundary**

  In `create-openpet-runtime.js`, pass `signal` to the retry-action, retry-identity, and accept-identity service calls. Update service method signatures and pass the signal into `runRepairWorkflow` and `runExclusively`.

- [x] **Step 4: Forward signal to plugin commands**

  In `repair-workflow.js` and `identity-acceptance.js`, call `pluginService.runCommand` with the fourth options argument `{ signal }`. Keep the payload unchanged so credentials and control fields do not cross the bridge.

- [x] **Step 5: Run the focused test after implementation**

  Run:

  ```bash
  node --test tests/services/creator-workflow-service.test.js
  ```

  Expected: all tests pass, including the three cancellation regressions.

### Task 2: Preserve cancellation through the Creator repair bridge

**Files:**
- Modify: `apps/desktop/src/services/plugin-service/bridge-handlers.js`
- Modify: `examples/plugins/creator-studio/service/studio-service.js`
- Modify: `examples/plugins/creator-studio/lib/bridge-client.js` only if its existing `signal` option does not already abort the outgoing HTTP request
- Modify: `tests/services/plugin-service.test.js`

**Interfaces:**
- Consumes: bridge runtime request signal supplied by `plugin-runtime-server`.
- Produces: `creatorRepair(plugin, serviceId, payload, { signal })` that forwards `{ signal }` to `runCommand`.

- [x] **Step 1: Add a bridge cancellation regression**

  Extend the Creator Studio dashboard repair integration test. Abort the dashboard HTTP request while the host command is running and assert the request rejects and the command process receives `SIGTERM`.

- [x] **Step 2: Implement the bridge signature and forwarding**

  The desktop service bridge forwards its request signal into `creatorRepair`; that handler checks cancellation around budget renewal and calls `runCommand(..., { signal })`. The Creator Studio HTTP server now converts dashboard client disconnects into the `AbortSignal` passed to `callBridge`; the existing bridge client already passes that signal into Node's HTTP request.

- [x] **Step 3: Run bridge-focused tests**

  Run:

  ```bash
  node --test tests/services/plugin-service.test.js
  ```

  Expected: all plugin service tests pass.

### Task 3: Verify runtime cancellation and documentation truth

**Files:**
- Modify: `docs/TODO.md`
- Modify: `docs/HANDOFF.md`
- Modify: `docs/project-context.json`
- Modify: `tests/docs/current-docs-authority.test.js`

- [ ] **Step 1: Run the complete core suite and syntax/build checks**

  Run:

  ```bash
  npm run test:core
  npm run check:syntax
  npm run check:docs-drift
  git diff --check
  ```

  Expected: exit code 0 for every command. If dependency setup prevents a command, record the exact missing dependency and do not claim the suite passed. In this checkout `npm run test:core` is currently blocked by missing `sharp`, Electron, and built workspace packages, so this step remains open.

- [x] **Step 2: Close the Creator cancellation queue item after focused evidence**

  Update `docs/TODO.md` and `docs/project-context.json` to state that Creator retry-action, retry-identity, and accept-identity cancellation now propagate through the Shell workflow and command runner, while preserving any remaining manual acceptance items.

- [x] **Step 3: Re-run focused documentation checks**

  Run:

  ```bash
  node --test tests/docs/current-docs-authority.test.js tests/scripts/check-docs-drift.test.js
  git diff --check
  git status --short --branch
  ```

  Focused runtime verification completed with `NODE_PATH` pointing at an existing checkout dependency tree: Creator workflow tests 70/70, plugin service tests 184/184, bootstrap runtime tests 3/3, and documentation tests 21/21. `npm run check:docs-drift`, `npm run check:node`, and `git diff --check` pass. `npm run test:core` and `npm run check:api-contract` cannot complete in this checkout because dependencies/workspace builds are missing. The pre-implementation red run was not captured. The full `npm run check:syntax` command was not run because it includes workspace builds; only the Node syntax check was verified.

  Commit the coherent workstream after rebasing onto current `main`:

  ```bash
  git add apps/desktop/src/services/bootstrap/create-openpet-runtime.js \
    apps/desktop/src/services/creator-workflow-service.js \
    apps/desktop/src/services/creator-workflow/repair-workflow.js \
    apps/desktop/src/services/creator-workflow/identity-acceptance.js \
    apps/desktop/src/services/plugin-service.js \
    apps/desktop/src/services/plugin-service/bridge-handlers.js \
    examples/plugins/creator-studio/service/studio-service.js \
    tests/services/creator-workflow-service.test.js \
    tests/services/plugin-service.test.js tests/main/bootstrap-openpet-runtime.test.js \
    tests/docs/current-docs-authority.test.js docs/TODO.md docs/HANDOFF.md docs/project-context.json \
    docs/superpowers/plans/2026-12-10-creator-cancellation-propagation.md
  git commit -m "fix(creator): propagate cancellation through repair workflows"
  ```
