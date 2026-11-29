# Final package action repair implementation plan

> **For agentic workers:** Execute inline using executing-plans, with focused regression checks after each task.

**Goal:** Repair localized final-package visual defects without regenerating unrelated accepted actions or allowing unlimited retries.

**Architecture:** The host final evaluator attaches a bounded, validated list of action-specific repair targets to its existing failure. The full-pet orchestrator catches that failure once and persists a consumed repair-round marker before dispatch. The action runner supports exactly one repair candidate using existing Provider, QA, evaluation, persistence, and budget paths. Package attempts receive unique output directories to preserve previous bytes.

**Tech Stack:** CommonJS, Node native tests, Sharp, existing Creator Studio host bridge.

## Global constraints

- Work on `codex/acceptance-80-full-chain`; preserve existing uncommitted changes and `cat_anime/`.
- Keep the 80-point acceptance rule, major-defect repair, hard rejection, and human selection boundaries.
- Automatic repair covers localized optional actions only. Idle, global defects, low confidence, hard rejection, and ambiguous feedback stop normally.
- At most one final-package repair round per durable run, one candidate per target action, existing host budgets unchanged.
- Failed repairs never become accepted checkpoints. Directional repair regenerates right plus its left mirror.
- No production deployment or paid generation is required to verify this code change.

### Task 1: Capture localized feedback

Files: `examples/plugins/creator-studio/lib/final-package-repair.js`, `host-model-bridge.js`, `tests/examples/creator-studio-final-package-repair.test.js`.

Interface: `resolveFinalPackageRepairTargets({ evaluation, gate, regions })` returns `[{ actionId, failureCodes }]` using only declared final sequence regions and known defects. Left maps to right. Unknown/global/idle/blocking defects prevent auto repair.

- [x] Add failing tests for Pip's wave style defect, directional pairing, and nonrepairable feedback.
- [x] Run `node --test tests/examples/creator-studio-final-package-repair.test.js` and confirm failure.
- [x] Attach targets and board/evidence bindings to `final_package_visual_gate_failed` errors, preserving existing failure behavior.
- [x] Give review boards and package/QA attempts unique directories; confirm older bytes survive.

### Task 2: Dispatch bounded repair

Files: `quality-first-action-runner.js`, `quality-first-full-pet-orchestrator.js`, `host-model-bridge.js`, corresponding tests.

Interfaces: runner `context.repairOnly=true` plus `context.failureCodes`; host `runAction({ actionId, canonical, profile, reasonDirectedRepair=false, failureCodes=[] })` bypasses checkpoint reuse only for the targeted repair. Orchestrator handles only a validated final-package repair error once.

- [x] Update the red orchestrator tests to throw the actual host failure contract, and add failure/resume/mirror cases.
- [x] Add a red runner test proving one repair dispatch, no initial candidates and no second repair even when rejected.
- [x] Implement the one-candidate runner branch, host context wiring, and durable one-round orchestration.
- [x] Rerun both suites and the host integration suite; verify same budgets and archive paths.

### Task 3: Verify and document

Files: `docs/pet-character-generation.md` links this plan and describes the bounded final feedback loop.

- [x] Run the final feedback, runner, orchestrator, host, evaluator, rig, Backend progress and workflow regression suites.
- [x] Run `npm run check:syntax`, `npm run check:docs-drift`, and `git diff --check`.
- [x] Report code verification separately from real Provider visual quality. Do not claim fresh art quality without generating and evaluating art.

### Task 4: Immutable checkpoint revisions and repair diagnostics

**Root cause:** Atomic JSON checkpoint writes do not protect frame files overwritten before publication. A later frame decode failure can invalidate the previously accepted checkpoint. Directional checkpoints also need one publication after both rows are prepared. Repair markers must remain visible through the renderer-safe projection.

**Files:** `host-model-bridge.js` prepares frame revisions; `full-pet-action-checkpoints.js` publishes a checkpoint batch; `quality-first-full-pet-orchestrator.js` uses batch publication for package directional repair. `creator-workflow-service.js`, shared contracts and `CreatorPane.tsx` expose sanitized repair status. Corresponding host/checkpoint/orchestrator/workflow tests verify failures and recovery.

**Interfaces:** Host `persistActionResults({ results: [{ actionId, result }], canonical, profile })` prepares all rows before calling `writeActionCheckpoints({ dataDir, runId, results })` once. Existing `persistActionResult` remains compatible. Frame output uses `quality-first/frames/<actionId>/<uuid>/`; mirror source uses a unique revision directory. Previous accepted bytes survive failures and successful replacements. No cleanup or paid generation is needed.

- [x] Reproduce a corrupt later frame replacing old accepted pixels before checkpoint publication.
- [x] Prepare immutable frame revisions and publish directional checkpoint batches once; prove a failed second row leaves both old checkpoints reusable.
- [x] Verify consumed-round status, target/code filtering, in-run evidence paths, and UI contract integration.
- [x] Run targeted regressions, syntax/type/build, document checks and diff checks; report the Provider and deployment boundary.

Verification on 2026-11-13:

- Targeted checkpoint, host, orchestrator, rig, Backend, workflow and view regression group: 258 passed, zero failures.
- `npm run check:syntax`, `npm run build:contracts`, `npm run check:api-contract` (10 checks), `npm run check:docs-drift`, and `git diff --check`: passed.
- Standard `npm run test:core`: 2526 passed, 26 browser launch failures due to missing Chromium headless shell revision1223, one skipped. This standard command is not recorded as passing.
- Both affected Dashboard browser files were rerun with an explicit executable path to the already-installed headless shell revision1248: 27 passed. The override was limited to a temporary Node preload in this test process; repository configuration and browser caches were unchanged.
- `npm run test:control-center` with the same temporary executable-path override: 82 passed.
- No real Provider generation, new visual score, or production deployment was performed. Immutable revisions are retained; this change does not implement automatic evidence cleanup.
