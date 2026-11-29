# Package Repair Layering Implementation Plan

> **For agentic workers:** Use executing-plans to implement this plan in the current session. Do not delegate work.

**Goal:** Give initial generation and incremental action replacement one bounded package-repair workflow, preserving job state and directional action consistency.

**Architecture:** Keep package repair orchestration in a pure callback-driven module next to the existing final-package repair target policy. Host runtime owns generation, mirroring, checkpoint batches and package IO; backend-runner owns leases, run persistence and replacement rollback. Both callers supply their existing public result serializer.

**Tech Stack:** CommonJS JavaScript, Node native tests, existing Creator Studio host callbacks.

## Global Constraints

- Preserve unrelated uncommitted changes and use the current feature worktree.
- Do not modify `cat_anime/`.
- No new video artistic quality gate; the bounded compatibility repair path remains reachable only for an explicit existing image final-package repair verdict.
- No paid generation, media download, evidence deletion or local deployment is needed for this refactor.
- UTF-8 without a BOM.

---

### Task 1: Reproduce incremental repair drift

**Files:** Modify `tests/examples/creator-studio-backend-runner-quality-first.test.js`.

**Interfaces:** Call existing `runQualityFirstActionRepair({dataDir, runId, actionId, plan, profile, runtime})`. Read its durable state with `readRun` from inside the repair callbacks.

- [x] Add regression fixtures starting from a reviewable run with idle and a directional pair. Retry a missing jumping action, then make the first package attempt throw a localized `running-right` repair verdict.
- [x] Verify the repair dispatch sees the current `generating` status, the unchanged lease and the newly accepted jumping result. Verify the second package sees the new running-left mirror, and pair publication uses `persistActionResults` once.
- [x] Make the mirror throw or return `ok:false`; assert no repaired right-only checkpoint is published and no second package attempt occurs.
- [x] Run `node --test --test-name-pattern='incremental package repair' tests/examples/creator-studio-backend-runner-quality-first.test.js`; four pre-fix assertions failed on stale run state, stale mirror selection and unnecessary packaging after mirror rejection.

### Task 2: Share bounded package repair orchestration

**Files:** Create `examples/plugins/creator-studio/lib/final-package-workflow.js`; modify `quality-first-full-pet-orchestrator.js` and `backend-runner.js` in the same directory.

**Interfaces:** Export `finalizePackageWithRepair({run, canonical, profile, actionResults, repairableActionIds, finalizePackage, runAction, mirrorRunningLeft, persistActionResult, persistActionResults, persistRunState, serializeActionResult})`, returning `{run, actionResults, packageResult}`. Persistence callbacks receive a complete run or the same action arguments as existing runtime methods. IO stays in those callbacks.

- [x] Move the shared target validation and single repair reservation into this module; reject malformed, duplicate, unsupported and non-accepted targets before dispatch. Require mirror support for right-facing gait repair.
- [x] Reserve the round by spreading the current durable run and retaining its lease; persist each repaired action result before the next dependency. Generate and validate the mirror before publishing a directional batch. Use the existing batch callback when supplied.
- [x] Call finalization exactly twice at most; validate the final artifact object in this module. Propagate provider, persistence and second-package errors without a retry loop.
- [x] Replace both copied catch blocks with calls to the shared workflow. Pass the latest action progress into incremental finalization, and forward `forceNewVideoBatch:true` through the initial action wrapper for explicit repair dispatches.
- [x] Run the regression from Task 1, then both complete backend-runner and orchestrator suites.

### Task 3: Verify policy boundaries and record results

**Files:** Add focused workflow boundary cases to `tests/examples/creator-studio-final-package-workflow.test.js`; update `docs/pet-character-generation.md` with the shared module boundary and this plan link.

- [x] Cover malformed targets, reserved rounds, directional mirror failure, failed checkpoint batch and second finalization refusal with zero additional dispatches.
- [x] Confirm the normal direct-use package path does one finalization and zero repair dispatches.
- [x] Run core and Backend regressions, syntax/type/build checks, API reconciliation and docs checks. Inspect `git diff --check` and the exact affected file diff. (`test:core` was attempted; browser-backed tests could not launch without the local Playwright Chromium binary.)
- [x] Record actual counts and limitations; keep modifications uncommitted for review because the worktree contains prior task changes.
