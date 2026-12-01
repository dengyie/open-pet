# Doro Pipeline Feedback Implementation Plan

> **For agentic workers:** Execute inline with executing-plans. Steps use checkbox syntax to track evidence, implementation and verification.

**Goal:** Preserve progress after an optional prepared-pose rejection and make partial-package review show all accepted phases at a readable, consistent scale.

**Architecture:** Convert only the known action-local visual refusal into a failed action result at the orchestrator boundary. Compact the official atlas proof using its declared available rows, retaining official row IDs, every frame and one shared crop. Share idle evaluation semantics between action and package review. No threshold or defect-policy changes.

**Tech Stack:** CommonJS, Node native test runner, sharp.

## Global Constraints

- Preserve existing uncommitted work, all paid Doro evidence and accepted asset bytes.
- Do not modify `cat_anime/`, deploy, or claim improved generation scores without fresh Provider evidence.
- Keep canonical, budget, integrity, persistence and unknown errors fatal.
- Keep 80 overall / 0.80 confidence acceptance and major-defect repair policy unchanged.
- Use UTF-8 without BOM. Link this plan from the canonical generation guide.

### Task 1: Isolate optional prepared-pose visual rejection

**Files:**
- Modify: `examples/plugins/creator-studio/lib/quality-first-full-pet-orchestrator.js`
- Test: `tests/examples/creator-studio-quality-first-full-pet-orchestrator.test.js`

**Interface:** `runActionWithEvents` returns `{ ok: false, actionId, failureCode: 'action_pose_visual_gate_failed', failureEvidenceRelativePath, candidates: [] }` only for non-idle initial action generation. Normal persistence and omission handling then applies. Other exceptions and final-package repairs propagate.

- [x] Add a regression with idle accepted, jumping throwing `action_pose_visual_gate_failed`, and failed/review still running. Assert failure checkpoint, safe retained evidence link, omission, and final evaluation.
- [x] Add fatal-error regressions for budget/integrity/unknown exceptions and idle pose refusal. Assert original error identity and no further dispatch.
- [x] Run `node --test tests/examples/creator-studio-quality-first-full-pet-orchestrator.test.js`; observe new regression fail before patch.
- [x] Add narrow exception conversion; never swallow persistence errors or retry paid generation automatically.
- [x] Rerun the same test file and verify all assertions.

### Task 2: Readable partial-package evidence with consistent idle intent

**Files:**
- Modify: `examples/plugins/creator-studio/lib/hatch-pet-sprite-review-board.js`
- Modify: `apps/desktop/src/services/hatch-pet-sprite-evaluator.js`
- Test: `tests/services/hatch-pet-sprite-review-board.test.js`
- Test: `tests/services/hatch-pet-sprite-evaluator.test.js`

**Interface:** `createFinalPackageEvaluatorBoard` keeps its existing inputs and returns compact sequence coordinates plus original atlas hashes. For official atlases, proof rows follow official order filtered by `availableActionIds`; all phases remain visible. Full nine-row boards retain their layout. A single idle policy sentence is used in both action and final-package prompts.

- [x] Add partial-atlas regression with idle/waving/failed. Check three contiguous sequence regions, every distinct colored frame, exact region pixels, one crop/scale and hash-bound metadata.
- [x] Add final-package request regression requiring the same natural-blink intent as individual idle review.
- [x] Run both test files and observe failures before patch.
- [x] Thread selected rows through atlas proof/montage rendering and metadata; use `Math.min(1536, availableRows.length * 256)` as official proof height. Retain the nonofficial fallback layout.
- [x] Reuse the idle policy in both evaluator scopes; do not alter numeric gates or reinterpret previously rejected evidence.
- [x] Rerun both test files including existing airborne-offset, cross-action-scale and all-phase proofs.

### Task 3: Replay evidence and record limits

**Files:**
- Modify: `docs/pet-character-generation.md`
- Update: this plan with observed verification.

- [x] Replay board rendering from the retained Doro atlas into a new evidence directory; verify accepted source file hashes remain identical.
- [x] Inspect the rendered board and record old/new geometry and metadata. Rendering does not establish a passing visual verdict.
- [x] Run focused orchestrator, host integration, board and evaluator tests, `npm run check:syntax`, `npm run check:docs-drift`, and `git diff --check`.
- [x] Document behavior, evidence paths, verification counts, and outstanding quadruped/action-quality work in the existing generation guide.

No commit, push or deployment is part of this plan.

## Verification record

- Initial orchestration regression: 29 passed / 1 failed. The failure propagated the real prepared-pose rejection and skipped later actions.
- Initial review regressions: 35 passed / 2 failed. Partial proof retained nine bands and final idle review lacked the individual idle policy.
- Final combined verification: 206 passed / 0 failed across orchestrator, host bridge, workflow service, review board and evaluator suites. Includes 13 new regressions.
- `npm run check:syntax`: exit 0, including the Control Center build. Existing bundle-size advisory remains nonfatal.
- `npm run check:docs-drift`: exit 0.
- `git diff --check`: exit 0.
- Actual Doro replay: 18 frame hashes verified; all 22 inspected input hashes unchanged. Proof 2048×1280; encoded image 1536×960; board SHA-256 `66f9a2c0ab78f0875cf1e706f89982f0a33c2626f73593c4bd18280faa9baeff`.
- Replay: `/Users/mango/.codex/visualizations/2026/11/08/01a1bbc5-f32d-75b2-87bb-5624f5fdbd91/doro-feedback-2026-11-14/replay.cjs`; adjacent `replay-result.json` contains input hashes and region geometry.
- No paid calls, new visual score, production deployment, commit, push or deletion in this iteration. The previous real Doro verdict remains failed at 78.
