# Prepared Pose Repair Implementation Plan

> **For agentic workers:** Execute inline with executing-plans, preserving the existing feature worktree. Track evidence before fixes.

**Goal:** Give a visually rejected jump/work preparation one durable, evidence-directed repair opportunity without overwriting paid evidence or relaxing gates.

**Architecture:** A focused `prepared-pose-repair.js` module validates retained rejection evidence, maps recognized major defects to fixed instructions, and reserves one repair per run/action/canonical with exclusive file creation. Existing pose resolvers supply a regeneration callback. Repair generation uses unique output/prompt paths and disables the existing soft identity retry; the ordinary Host Provider/evaluator budgets remain authoritative. Both original and repaired poses use the same visual gate.

**Tech Stack:** CommonJS, Node native tests, filesystem hash binding, sharp fixtures.

## Global Constraints

- Preserve all prior changes, paid Doro evidence, accepted frames and canonical thresholds.
- Repair only image `jumping` and stationary-work `running`, with confidence >= 0.80 and localized recognized major defects in a repair verdict.
- Never repair blocking defects, unreadable boards, low confidence, ambiguous evidence, source mutation, budget errors or unknown errors.
- At most one extra creative generation request per action/canonical, shared by start and peak. Existing bounded Host routing retries count against normal Provider budgets; no new budget setting is added.
- Persist the reservation before paid dispatch. A missing result after interruption does not restore the slot.
- Never rescore byte-identical rejected output. Keep independent approved-source reuse and video behavior.
- UTF-8 without BOM. No commit, deployment, deletion or threshold change.

### Task 1: Evidence-bound repair reservation

**Files:** Create `examples/plugins/creator-studio/lib/prepared-pose-repair.js`, test `tests/examples/creator-studio-prepared-pose-repair.test.js`.

**Interface:** `reviewPreparedPoseWithRepair({ dataDir, run, canonical, actionId, reference, keyframeRole, review, regenerate })` returns the original or repaired approved reference. It throws the original refusal when repair evidence is ineligible or the durable slot is consumed, and propagates repair failures.

- [x] Add a failing regression for style rejection followed by one directed regeneration and strict review. Assert the reservation exists before callback execution.
- [x] Cover shared start/peak slot, process restart, concurrent calls, duplicate output, second rejection, invalid scope/region/confidence/defect, source and evidence mutation, unsafe paths, budget and persistence errors.
- [x] Verify rejection artifacts against exact retained source/canonical/board hashes and original evaluation. Build instructions from an allowlist, never model-authored prose.
- [x] Create the reservation exclusively; retain an immutable outcome and include audit artifacts on a repaired approval.
- [x] Run the new test file red then green.

### Task 2: Pose resolver and unique generation integration

**Files:** Modify `examples/plugins/creator-studio/lib/host-model-bridge.js`; extend host model bridge tests.

**Interfaces:** Resolver review callbacks gain `regenerate({ repairRevision, requestedChanges, allowSoftIdentityRetry: false })`. `generateActionKeyframe` accepts those optional fields, threads directives into the prompt compiler, and writes repair prompts/raw images under a unique suffix.

- [x] Add regressions proving repair directives reach the compiled Provider prompt and unique output path, with no soft identity retry. Confirm original files remain unchanged.
- [x] Centralize generation-result-to-reference validation for both initial and regenerated poses, including distinct peak conditioning.
- [x] Wire repair only into image jump/work review; retain existing approved-source reuse before dispatch.
- [x] Run host and repair tests, including existing refusal, source-hash and budget checks.

### Task 3: Replay retained evidence and verify

**Files:** Update `docs/pet-character-generation.md` and this plan.

- [x] Read the real Doro rejected verdicts offline and confirm eligibility and derived directives without changing original run state or making paid calls.
- [x] Run focused repair, host, orchestrator, evaluator and workflow regression tests, syntax/build, docs drift and diff checks.
- [x] Record actual counts and limits. Distinguish repaired code behavior from fresh generated-art quality.

## Verification and outcome — 2026-11-14

- Evidence and resolver regressions were observed failing before their implementations. Additional failures proved retry archives omitted repair reservations and that copied audit artifacts could change unnoticed; both regressions now pass.
- Focused Node verification passed **346/346** tests across prepared-pose repair, Host bridge, backend retry, action/final orchestrators, final-package repair, workflow and evaluator/review boards. The complete review/repair/restore fixture uses actual image boards and mocked generation/evaluation.
- `npm run check:syntax` passed JavaScript validation, TypeScript checking, native helper build checks and the Control Center production build. Vite retained its existing large-chunk advisory. `npm run check:docs-drift`, `git diff --check` and UTF-8/no-BOM checks passed. No full Node suite or desktop UI acceptance is claimed.
- Offline real-evidence replay authorized the jump's localized style/consistency repair and refused work's readability-only diagnostic. Replay evidence is `doro-feedback-2026-11-14/prepared-pose-repair-replay.json` in the task evidence directory documented in the [Doro record](../../release-evidence/creator-workflow-host-smoke/2026-11-14-doro.md). No paid call, new reservation or original evidence mutation occurred.
- Original Doro art remains **78, failed**. A new paid generation and fresh package evaluation remain separate quality work. No commit, push or production deployment occurred.

Policy and remaining quality work: [pet generation documentation](../../pet-character-generation.md#101-doro-feedback-failure-isolation-and-consistent-package-review).
