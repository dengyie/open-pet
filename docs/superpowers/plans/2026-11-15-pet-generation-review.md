# Pet Generation Review Implementation Plan

> Execute inline in the existing isolated checkout, task by task. Findings and evidence: [review record](../../pet-generation-review.md).

**Goal:** Close confirmed pet-generation integrity and interruption gaps without weakening visual gates or purchasing replacement art.

**Architecture:** Reuse the existing hash-bound checkpoint validator at final packaging. Persist every dispatch outcome before starting another paid call; restore current-version partial video batches and retain technical failures without pretending they have frames. Propagate cancellation as a terminal scheduling signal.

**Tech Stack:** Node native test runner, CommonJS, Sharp, existing Host bridge and candidate store.

## Global Constraints

- Preserve unrelated edits, existing accepted Doro checkpoints, `cat_anime/` and all unique generation evidence.
- UTF-8 without BOM. No production change, commit, push or new paid generation is needed.
- Keep current quality thresholds and automatic-versus-human selection semantics.
- Entry: [Pet generation contract](../../pet-character-generation.md); prior [video reliability iteration](2026-11-15-video-pipeline-reliability.md).

### Task 1: Validate checkpoints at the final package boundary

**Files:** `examples/plugins/creator-studio/lib/host-model-bridge.js`, `full-pet-action-checkpoints.js`, `tests/examples/creator-studio-host-model-bridge-quality-first.test.js`.

**Interface:** `finalizePackage({ canonical, profile, actionResults })` requires every packaged successful row to pass `resolveReusableActionResult` with current plan/canonical/profile/processor/quality bindings and registered frame count. Invalid accepted rows throw `action_checkpoint_invalid` before atlas construction or evaluation.

- [x] Add regression cases for changed bytes, stale canonical/processor, incomplete frame count and a successful checkpoint excluded by the current result set. Use a real Host runtime and forbid downstream bridge evaluation.
- [x] Run the new cases to capture failing evidence.
- [x] Select only rows explicitly accepted in current `actionResults`, revalidate bindings/frame hashes, and validate rig provenance before atlas construction. Do not silently omit a corrupted accepted row.
- [x] Run host/checkpoint suites and record fresh output.

### Task 2: Stop cancellation and persist paid candidates immediately

**Files:** `examples/plugins/creator-studio/lib/quality-first-action-runner.js`, `tests/examples/creator-studio-quality-first-action-runner.test.js`.

**Interface:** Each successful or failed `dispatch` invokes `persistCandidate` before another reservation; persistence errors escape generation error handling. Abort errors (`AbortError`, `ABORT_ERR`, video cancellation codes) stop the batch after preserving evidence.

- [x] Write failing tests for cancellation during first/second dispatch and observing the first completed save before a second dispatch. Add persistence-failure case asserting exactly one paid call.
- [x] Run the action-runner file to confirm failures.
- [x] Persist outcomes at the dispatch boundary; retain final evaluation writes. Rethrow cancellation before replacement/repair. Mark failed video strategy consistently for recovery validation.
- [x] Re-run the action-runner suite.

### Task 3: Recover partial and mixed technical video batches

**Files:** `examples/plugins/creator-studio/lib/interrupted-video-candidates.js`, `host-model-bridge.js`, `tests/examples/creator-studio-host-model-bridge-quality-first.test.js`.

**Interface:** Current-version ordinary restoration accepts a contiguous prefix of initial dispatches, with optional duplicate replacement, when an unevaluated complete candidate or interrupted evaluator exists. Failed technical entries retain their validated artifacts, request ID and failure codes without decode/evaluation. Migrations keep their existing strict complete-evidence contract.

- [x] Add failing mixed technical/evaluator and single-initial restoration cases; validate hashes before returning candidates. Test actual host context so pending count is generated only when appropriate.
- [x] Run the Host recovery cases, confirm failure, then implement the current-version restoration branch.
- [x] Require one consistent batch UUID and bindings, contiguous indices and exact required review frames for usable candidates. Reject ambiguous/corrupt records. Avoid replaying completed rejected batches; recover explicitly passed results interrupted before checkpoint publication with fresh evaluation.
- [x] Run Host/backend/action/candidate integration regressions.

### Task 4: Review record and verification

**Files:** Add `docs/pet-generation-review.md`; link it from canonical generation documentation.

- [x] Record confirmed findings with locations, tests, residual upstream art-quality and recovery limits. Distinguish resolved defects from proposed follow-ups.
- [x] Run focused generation suites, `npm run check:syntax`, `npm run check:api-contract`, `npm run check:docs-drift`, and `git diff --check`.
- [x] Confirm existing real checkpoint evidence remains unchanged; report test counts and explicit limitations.

## Result

Completed on 2026-11-15. Final scoped run: 928 passed, zero failures, zero skipped. Syntax/type/build, contracts/API and documentation checks passed. Read-only Doro validation preserved its checkpoint SHA and three accepted actions. No paid generation, production deployment, commit or push. See the review record for evidence and remaining limitations.

## Follow-up: durable publication progress (2026-11-16)

Execute inline in this existing isolated checkout. Reference: [review record](../../pet-generation-review.md).

**Goal:** Keep public action progress aligned with successfully published checkpoints when dependent mirroring or package evaluation fails.

**Root cause:** Ordinary orchestration persists a directional result only after mirroring. Manual selection's failure handler restores its pre-materialization pending state even after checkpoint publication.

**Files:** `quality-first-full-pet-orchestrator.js`, `backend-runner.js` under `examples/plugins/creator-studio/lib/`, and their existing test files.

- [x] Add red tests for a thrown mirror after publishing the right action, and manual selection failures during mirror/package stages (including idle profile reconstruction). Assert durable progress, retained selection and removal of stale package artifacts.
- [x] Persist the ordinary action view immediately after checkpoint publication, before dependent work; stop if that state write fails.
- [x] Track manual selection's latest durable state and persist each published action/profile before mirror/package work. Failure handling must use the latest published state, while pre-publication failures retain the pending human choice.
- [x] Run the original red cases and affected generation regressions; run syntax/build, contract, documentation and diff checks. Record outcomes in the linked review record.

No paid generation, upstream changes, threshold adjustments, production deployment, commit or push are required.

Result: six red cases reproduced, 88 affected tests and 944 scoped generation tests passed with zero failures/skips. Syntax/type/build, API contract (10), docs truth (42) and diff checks passed. Doro checkpoint bytes, accepted rows and all 18 frame hashes remained unchanged. Full evidence and the cross-file transaction limit are recorded in the linked review.

## Follow-up: block duplicate dispatch after interrupted task acceptance (2026-11-16)

Execute inline. Use the existing Host retry action; add no configuration or upstream dependencies.

**Root cause:** Raw video execution/receipt files precede candidate persistence. Candidate-only restoration can return an empty or partial batch despite another already accepted task, allowing a fresh paid dispatch with a new UUID.

**Boundary:** A read-only guard checks action execution evidence before restoration, migration, pose generation or archiving. A current or committed archived candidate accounts for an execution only when its identity and actual retained manifest/receipt hashes match. Unrecorded, changed, malformed or uncertain evidence blocks generation with a typed nonretryable error and retained task/evidence identifiers. An interrupted prepared manifest without a receipt is also ambiguous and must not authorize another POST. This iteration prevents duplicate spending; automatic remote polling/download reconciliation is a separate feature.

**Files:** Add `examples/plugins/creator-studio/lib/video-dispatch-recovery.js`; integrate at `host-model-bridge.js:runAction`; add `tests/examples/creator-studio-video-dispatch-recovery.test.js` and real Host integration cases in the existing quality-first test file. Record results in the linked review.

- [x] Reproduce missing-record and partial-batch duplicate dispatch through actual Host runtime tests; forbid video/pose generation and retain unchanged evidence.
- [x] Implement `assertVideoDispatchesRecorded({ dataDir, runId, actionId })` before retained-candidate loading. Validate real paths, scopes, manifest/receipt identity and hash-bound active/archived proof; never mutate source evidence.
- [x] Cover archived resolved batches, late receipts, corrupt evidence, symlink escapes, different action scope and prepared/unknown outcomes. Require unresolved original task identifiers in the error.
- [x] Re-run original failures, full scoped generation regressions, syntax/build, API, docs and diff checks. Read-only test against the retained real Doro orphan; preserve accepted checkpoints and all source evidence. No paid calls, upstream changes or deployment.

Result: 34 recovery cases and two Host regressions added; final full scoped run passed 983/983, zero failures/skips. Syntax/type/native/build, API 10, docs 42 and diff checks passed. Real Doro read-only checking located the exact accepted orphan after allowing completed legacy archives; 30 tracked evidence files, including checkpoint/run metadata and all 18 accepted frames, were unchanged. Automatic polling/download reconciliation remains explicitly outside this fix.

## Follow-up: resume accepted video tasks through normal retry (2026-11-16)

Execute inline with the evidence-driven workflow. The active objective remains a fully accepted video-generated character, including all planned actions and package acceptance.

**Goal:** Turn the receipt guard's recoverable accepted-task case into read-only remote reconciliation and normal local candidate processing/evaluation. Keep unknown submissions without task IDs fail closed.

**Design:** Factor the Provider's accepted-task read/download implementation into `resumeVideo`, requiring an exact persisted receipt. Extend the existing video bridge payload with `resumeTask`; the owner service must route this exclusively to GET/content operations. Resume reads do not reserve/record a new creative dispatch. Preserve existing receipts and manifests; recovered processing has a fresh evidence directory while retaining the original dispatch proof. Bind new executions to candidate identity, attempt kind and current plan/profile/processor; validate older receipts conservatively against canonical, driver, processing and a unique contiguous batch.

- [x] Add red provider/service tests proving accepted-task GET/content recovery, receipt/model/task/path validation and zero POST. Implement shared accepted-task reads and exclusive downloads; existing output can be reused only with hash-bound download evidence. Existing shared read/cancellation regressions remain required in verification.
- [x] Extend both Host and Backend video capability accounting paths so only a validated resume operation bypasses new creative-call accounting. Add bridge/accounting regressions; malformed resume input must fail without falling back to generation.
- [x] Refactor local video completion into a shared function, validate retained execution evidence, and recover into fresh processing directories. Persist recovered candidates before evaluation. Test no-paid Host retry from missing candidate records, stale binding refusal and a second retry after evaluator interruption. Existing partial-batch tests remain required in verification.
- [x] Run affected and full regression checks, sync the isolated test Host when idle, and recover the real retained Doro task using its receipt. Run actual visual acceptance; retain the 80-point and defect gates.
- [ ] Improve source motion based on the 67-point waiting verdict, continue all missing actions and full package validation. Complete only with all-nine action and package evidence, without claiming completion from partial acceptance.

Live progress: the receipt read returned HTTP 410; exact previously downloaded QA bytes were then recovered through the new hash-bound local path and normal Backend retry. The action reached a real Sol visual verdict of 67 and was rejected. Provider148 unchanged; Evaluator115→119 includes unavailable Astra attempts and final package review. No missing action is newly accepted. All original accepted rows and 18 frame hashes were preserved. The complete character goal remains active; subsequent work must improve source action fidelity rather than repeat paid evaluations of the same rejected board.

Recovery verification: 1,209 scoped tests passed, zero failures/skips, including shared Provider reads, both creative-accounting paths, actual Host recovery, real FFmpeg/matte processing, local task-bound QA video reuse, stale/altered evidence refusal and a second evaluator retry with no replacement generation. Syntax/type/native/Control Center build, API contract 10, docs truth 42 and diff checks passed. The fresh evidence logs and real ledger/preservation results are linked from the review record.

## Follow-up: patient waiting source motion (2026-11-16)

**Evidence:** The recovered Muse v3 video scores 67, with readability48 and cross-frame64. Its contact sheet shows whole-body left/right rotation and eye closure, contradicting a patient hold with stable identity. The existing prompt asks for head turns and its repair repeats the same motion.

**Change boundary:** Update only waiting's native I2V instruction/timing to a low existing-appendage patient hold and one small ground tap, with fixed front-facing head/body, eyes open and explicit support-limb roles. Keep all other action semantics, driver frame counts, 80-point/major-defect gates and video-first provenance. Give the prompt compiler a new version; recovered old videos retain their original prompt version.

- [x] Add and run a red regression covering initial/repair waiting prompts: patient hold and low tap, explicit stable head/body/ornaments, open eyes, six ordered timing beats, no requested head-turn sequence.
- [x] Implement the bounded waiting prompt and version update, run prompt/recovery/Host regressions and preserve old prompt restoration behavior.
- [x] Synchronize the isolated plugin while idle, take baseline evidence and run one bounded normal waiting retry. Follow the original task/Job to a terminal result; no resubmission on observation timeout. Inspect delivered motion and actual quality verdict.
- [x] Record actual scores/cost counters and retained accepted frames, then use results to decide the next missing-action/source-motion iteration. The whole character remains incomplete until all planned actions and package gates pass.

### Same review: align work timing with actual decoder samples

The work evaluator/image contract expects contact, lift, tap, lift, tap, contact at six uniformly decoded frames. Current Muse timing instead places first tap at 1–2s, lifted gap at 2–3s, second tap at 3–4s and lift at 4–5s. At actual decoded times (approximately 0, 1.2, 2.4, 3.6, 4.8, 6s), all four middle frames have the opposite contact/lift role. Correct this local scheduling contradiction without editing source pixels or relaxing the gesture.

- [x] Add a red test using actual `selectFrameIndexes` samples for 6/12/30s clips and 24/30fps. Parse generated phase timing and require contact/lift/tap/lift/tap/contact at the decoder's selected frames, matching normal and final evaluation intents.
- [x] Place each held work phase around the actual sampling centers, retaining two taps and the neutral return. Update obsolete exact-timing expectations and run prompt/Host/recovery tests.
- [x] Record this as a code timing correction; the attachment failure means no new live video validates improved artwork yet. Keep the active all-actions objective intact.


Result: prompt and shared generation/evaluator definitions now use the patient low-appendage hold and tap; initial/repair prompts preserve the same anatomy and support roles. Work timing is held at 0–0.6s contact, 0.6–1.8s lift, 1.8–3s first tap, 3–4.2s lift, 4.2–5.4s second tap and 5.4–6s neutral contact, scaled with clip duration. Actual decoder-index regressions cover 6/12/30s and 24/30fps. These changes pass 1,211 scoped tests; they do not establish improved live artwork.

The one normal waiting retry failed with `upstream_attachment_broken` before video delivery. Task `task_hGMwEANbqSxfj4HZqTq3lH8cLlKYRWFR` and Job `creator.workflow:83a72805-c7d2-4f28-839f-8595df4a16ce` are retained under the real Doro evidence record. Provider148→149, Planner2 unchanged, Evaluator119 unchanged. No replacement submission or new visual score followed. Accepted canonical, three accepted action rows and all 18 frame hashes are preserved. All-nine action and final-package acceptance remain pending; the prior waiting67 remains a rejection. See the linked review for final verification and runtime synchronization evidence.


## Follow-up: explicit durable Muse submission identity (2026-11-16)

**Failing live evidence:** Normal work retry Job `creator.workflow:5226b8d7-a615-46db-885a-eb691851fada` returned HTTP409, `Idempotency-Key reused with different request`. No video or evaluator verdict was delivered. OpenPet's actual `fetchJson` POST supplies no idempotency header at all; a runId-derived key is not being sent. The upstream reason for rejecting an unkeyed request is outside this change, but the missing client submission identity violates the documented Muse contract and prevents reliable attribution.

**Minimal client fix:** For each Muse dispatch, derive a bounded explicit key from its unique output identity and normalized wire-body hash. Persist a secret-free `.submission.json` proof before POST and send the exact key through the Provider fetch helper. Fresh dispatch refuses an occupied proof, including timeout/cancellation; accepted-task resume remains GET/content only. Do not add automatic POST replay. Capture the proof as execution/candidate evidence. Keep the original409, generic409, timeouts and unknown submission outcomes fail closed; this change does not authorize replacing those submissions.

- [x] Add red Provider tests proving explicit unique keys for distinct dispatch destinations/body changes, pre-POST durable request hash proof, bounded header validation and no replay after an occupied proof. Add a runner/evidence test retaining the submission proof across provider failure.
- [x] Implement the minimum request/proof/header paths; preserve accepted receipt compatibility and existing GET-only recovery behavior.
- [x] Run affected and full scoped tests, syntax/type/build, API/docs/diff checks; sync idle isolated Host and validate installed bytes.
- [x] Follow one corrected normal missing-action retry to its terminal result; retain all accepted assets, original409 evidence and counters. Never equate accepted task or successful Job with all-nine artwork/package acceptance.


### Same live retest: prepared-image failure recorded as video model

The corrected inspection retry stopped locally at `unsupported repair migration`, before any creative call. Its retained current-version repair has `strategyId: video-muse-video`, but `model: gpt-image-2`, no video artifacts and only `video_start_frame_rejected`; the runner copied the last image keyframe model into the video candidate. Preserve video-model identity for new failures and retain image attempts separately. Before migration, recognize a fully current-bound batch composed solely of explicit pre-video start-frame failures with no video/task/artifact evidence; validate scope, provider/strategy, model-attempt attribution and bindings, then return no reprocessable material. Do not skip mixed, stale or unknown video outcomes. Preserve the old record unchanged.

- [x] Add failing runner identity and retained-current-pre-video failure tests, including stale bindings/evidence refusal.
- [x] Fix only failed-video provenance and the exact no-video migration bypass; rerun full verification before live retry.

Result: current-bound pre-video failures no longer trigger processor migration; new failed video candidates retain the video model and separate image-model diagnostics. The isolated inspection retry passed that prior local block, completed its image conditioning request and reached one Muse POST, which returned HTTP409. It stopped without replacement or evaluation. Request/body/key bindings and subsequent read-only recovery refusal were independently verified. Provider151→153, Planner2 and Evaluator119 unchanged; accepted canonical/three rows/18 frames preserved. Full Node verification passed3943, failed0, skipped1; core2759/0/1 and82 UI regressions passed with the documented existing Chromium executable. Source Electron runtime smoke,694 tooling tests, syntax/type/build, API10, docs and diff checks passed. Evidence: [Doro record](../../release-evidence/creator-workflow-host-smoke/2026-11-14-doro.md). Doro remains3/9; this closes the client fixes, not complete-character acceptance.

## Follow-up: enforce the approved bundle export boundary (2026-11-16)

**Goal:** Make explicit-run bundle export enforce the same approval and current-artifact checks as automatic selection and import. This does not add artistic approval or replace the all-nine-action acceptance objective.

**Root cause:** `resolveRunId` filters statuses only when inferring a run. `commands/export-bundle.js` does not recheck an explicit run's status, artifact ownership or current QA before returning a bundle path.

**Files:** `examples/plugins/creator-studio/commands/export-bundle.js`; `tests/examples/creator-studio-export-boundary.test.js`; this plan and its linked review record.

- [x] Reproduce explicit unapproved/failed run export and cross-run/outside-root bundle export through the real command. Preserve successful approved/imported exports, including automatic selection.
- [x] Require approved/imported status, current full-pet QA, a regular bundle owned by the exact run and unchanged recorded bundle hash when available. Reuse existing validators; no new configuration or approval action.
- [x] Re-run the original reproductions and relevant plugin/full-pet/Host regressions; verify syntax/build, contracts, docs and diff. Preserve real Doro evidence and confirm no Provider/Evaluator calls.

Execute inline in the existing isolated checkout. No production change, paid generation, commit or push is required.

Result:11 failures reproduced before implementation; the15-case export boundary suite and related plugin/full-pet/Host/workflow/Backend regressions passed324/324, zero failures/skips. Syntax/type/native/build and API10 passed. A read-only real Doro invocation refuses final export from its failed run and leaves22 retained files, all accepted rows and usage unchanged. The same model discovery returns only the three Grok aliases and Muse; no replacement generation was attempted. Doro remains3/9; see the linked review and Doro record for evidence.

## Follow-up: reconcile legacy downloaded technical rejections (2026-11-16)

**Evidence:** Right-gait candidate `video-52f86fdf-22c6-4f7a-ad18-3d22ba317a08-2` retains its task ID and exact archived raw-video hash but has only the deterministic `loop-seam-too-large` technical rejection, so the legacy dispatch guard incorrectly requires a visual decision that this ineligible candidate never receives.

**Minimal change:** In the existing legacy-only raw-video branch, also recognize a technically ineligible candidate with no pending visual review and only registered local video technical failures. Keep task/strategy/model identity, real-path and exact raw-hash checks. Missing modern manifests, unresolved submissions, unregistered/transport failures and missing raw proofs remain blocked.

**Files:** `examples/plugins/creator-studio/lib/video-dispatch-recovery.js`, its existing test file and linked review/evidence records.

- [x] Reproduce the legacy archived technical rejection, and add negative cases for pending review, unknown codes, missing task identity and missing/tampered raw proof.
- [x] Reuse the registered local technical-failure predicate; rerun recovery/Host regressions and recheck the real right-gait scope without changing its evidence.
- [x] Sync the idle isolated plugin. If the action is reconciled, try the existing configured Grok video model through one normal bounded right-gait retry; follow the original Job to terminal state, restore the prior model and preserve accepted assets/counters. Do not replay Muse's unresolved actions.
- [x] Record actual outcomes and run syntax/build, API/docs/diff checks. Complete character acceptance remains all-nine plus final package, not this compatibility fix.

Result:3 red cases reproduced; recovery/Host/provider/action/service regressions passed337/337, zero failures/skips. The real old right-gait technical rejection is now reconciled without evidence mutation. The first model-switch Job stopped locally on the intentionally incompatible old Muse repair, spending zero calls. Its single rejected active candidate and16 hash-verified artifacts were then committed through the existing archive function before one fresh Grok batch. That batch completed its image conditioning request but received HTTP400 rejecting `/v1/videos`, with no task ID or new art verdict. Model restored to Muse; Provider153→155, Planner2 and Evaluator119 unchanged, three accepted rows/18 frames preserved. Current nine-action/package audit explicitly fails completion. See linked review/Doro evidence for the boundary errors and required external recovery.
