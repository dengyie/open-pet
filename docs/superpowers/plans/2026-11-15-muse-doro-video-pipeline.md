# Muse Doro Video Pipeline Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Finish the Doro action pack through the actual Creator video pipeline and evaluate the complete package against the existing 80-point acceptance gate.

**Architecture:** Extend the existing asynchronous video provider with an exact Muse capability. Keep credentials in the host, run generation through Backend Jobs, and reuse decoding, matting, candidate evaluation and package export. Preserve canonical and historical generation evidence.

**Tech Stack:** Node native tests, Electron Backend, React Control Center, ffmpeg, sharp, Mango asynchronous video API.

## Global Constraints

- Preserve unrelated work and existing canonical/accepted evidence.
- Do not modify `cat_anime/` or override quality scores.
- Video drives action motion; conditioning images may supply first frames.
- Keep credentials and private upstream addresses out of product artifacts.
- Submit actions sequentially, retain paid task IDs, and avoid ambiguous POST replays.

### Task 1: Muse request contract

**Files:** `examples/plugins/creator-studio/lib/video-provider-capabilities.js`, `grok-video-provider.js`, `tests/examples/grok-video-provider.test.js`.

**Interfaces:** Export `isSupportedVideoModel(model)`; Muse sends `images: [dataURL]` and explicit `duration` while preserving Grok behavior.

- [x] Add failing identification, discovery and request tests.
- [x] Verify failures, implement capability and request adaptation, rerun provider tests (28 passed).

### Task 2: Host and UI integration

**Files:** `apps/desktop/src/services/video-generation-model-service.js`, `examples/plugins/creator-studio/lib/host-model-bridge.js`, `apps/control-center/src/panes/AiPane.tsx`, `apps/control-center/src/api/demo-control-center-api.ts`, matching existing tests.

**Interfaces:** Saved Muse settings enable `runVideoAction`; catalog and selector expose Muse through existing configuration APIs.

- [x] Add failing service and routing coverage (3 failures reproduced).
- [x] Accept supported video models, expose Muse in UI and rerun focused regressions (172 passed; 94 additional Job/checkpoint regressions passed).
- [x] Diagnose and repair public media delivery without a private runtime bypass (strict Muse media envelope gateway override; actual Mac downloads verified).

### Task 3: Actual Doro action jobs

**Files:** Isolated Doro evidence root and installed Creator plugin; existing `video-action-runner.js` only when observed failures justify changes.

**Interfaces:** Backend `retry-action` Jobs produce raw videos, frames, evaluations and accepted action checkpoints.

- [x] Preserve baseline run, checkpoints, ledger and canonical hashes in `muse-pipeline-20261115/baseline-run`.
- [x] Sync plugin, restart isolated host when idle, configure Muse through Backend API.
- [x] Run missing-action retries sequentially: jumping/waiting/work/review produced videos; right gait stopped at rejected start-frame, leaving left derivation blocked. This is execution coverage, not acceptance.
- [x] Inspect actual failures and repair prompts/processing with regression evidence (concise native-motion prompts, anatomy/reference propagation, canonical-guarded enclosed-chroma matting and strict local retained-video reprocessing).
- [x] Produce new video-derived idle91/waving93/failed89 checkpoints by reprocessing retained paid videos; preserve prior image and video revisions.

### Task 4: Final acceptance and accounting

**Files:** `docs/release-evidence/creator-workflow-host-smoke/2026-11-14-doro.md` and its existing linked generation documentation.

- [ ] Evaluate the complete pack, require overall >=80 and no blocking/major defects, export accepted result.
- [x] Run focused regression, syntax/build and diff checks relevant to the final changes (169 focused tests; syntax/type/build; API/docs/diff checks; browser rerun27/27).
- [x] Record real task outcomes, ledger changes, unresolved limitations and deliverable paths (final3/9; confirmed video net$17.20; whole-pack acceptance remains blocked).
- [x] Do not commit, push or install to production as part of this scoped request.


## Execution checkpoint

Actual video motion remains below the unchanged80-point gate. The earlier accepted idle94 is archived; forced video retry invalidated its active checkpoint and scored57/51/48/49. Waving93 and failed90 remain active. Run state after idle is `recovery-required`, with zero Jobs/reservations. All18 historical accepted frame hashes and canonical record were independently checked unchanged. Do not mark Task4 complete or claim a complete pet until all actions and the final package pass.

Upstream evidence shows Muse is an auto-routing general agent, with no enforceable native video model selector. Existing long prompts encourage static-image transforms. The next bounded experiment uses a concise natural joint-motion prompt and explicitly refuses code-generated static substitutes; it cannot establish model provenance on its own. See the [evidence record](../../release-evidence/creator-workflow-host-smoke/2026-11-14-doro.md#actual-creator-muse-video-pipeline--2026-11-15).

Current checkpoint: new video-derived idle91, waving93 and failed89 accepted under Sol after the matting fix. Remaining actions and complete-package evaluation are pending. The previous execution checkpoint above is historical. See linked evidence for individual rejected repair scores, strict no-paid recovery, and new gait attempt.


2026-11-15T01:46Z continuation: review77/78/78 and slow-cycle right gait68/69/78 remain rejected. Corrected-clearance jump produced4 actual MP4s;2 source-clipped and2 matte-invalid, with independent source diagnosis pending. Accepted video rows remain3/9. Dense work source evidence reproduced cheek touching and holder/tapper role swapping; the fixed-role prompt passed its red/green regression and the latest four-file run passed228 tests. Plugin sync `15fedc82-60da-40a6-9dbf-2f01ecfd513a` installed package hash `dd3d8d3953986417b4eeb99b60751e0cd46adf7649c3adda23f54ff17e9ab924`. A fresh sequential work/wait/review run is active. Canonical and18 historical plus18 current accepted frames were verified byte-identical at01:46:47Z. Task4 remains incomplete.


Final checkpoint2026-11-15T02:36Z: remaining whole-pack Task4 is unresolved. Latest jump67/63 plus2 technical rejections, work75 maximum, waiting69 maximum, review76 maximum, right gait78 maximum; left derives only after accepted right. Accepted video checkpoints3/9 remain idle91/wave93/failed89. Final228 focused tests, syntax/type/native/build, API contract10, docs/diff checks passed. SHA256 verification preserved canonical and18 historical+18 current accepted frames, zero Jobs/reservations. Verified video gateway accounting confirms$17.20 Creator net and$4.20 unknown, not an all-modality total. The QA preview clearly labels partial acceptance. Detailed evidence is linked above; no complete-pet export, commit, push or production installation was performed.


## Muse channel update continuation — 2026-11-15

Execution remains inline in the existing isolated worktree. Preserve all original Doro evidence and accepted checkpoints.

- [x] Read running Muse contract: asynchronous failures add `error_code`; attachment failure and native tool unavailability must stop creative replacement.
- [x] Reproduce missing structured-code handling with five failing provider regressions; implement normalization in `grok-video-provider.js` without changing ordinary creative-failure policy.
- [x] Run provider/action-runner regressions (77 passed) and scoped generation regressions (933 passed).
- [x] Sync Creator plugin; identify that the resident Host still caches its previously loaded video adapter; restart only the idle isolated Host to load the adapter correction.
- [x] Recover the newly retained waiting candidate through a working visual evaluator; preserve original evaluation failures and identify any evaluator change.
- [x] Verify real terminal-task error classification with a read-only GET, accepted frame hashes, empty Jobs/reservations and seven-task authoritative video billing.
- [x] Record final acceptance status and unresolved external blockers in the existing evidence and Muse contract documents.

The first live continuation submitted two video tasks: one downloaded/processed and one returned `[upstream_attachment_broken]`. It ran before the Host adapter restart, so it does not validate the new classification. Visual evaluation failed with HTTP503 on `gpt-6.1-sol`; both configured and default routing probes also returned503. Model discovery alone is not evaluator health. Existing `gpt-6.1-terra` and `gpt-6-astra` text probes returned200; actual vision evaluation remains to be checked. No new action acceptance is claimed at this checkpoint.

Continuation outcome: retained waiting69/repair59 rejected; review70/70/69 under Terra and recovered repair77 under Astra rejected. Recovery of the pending review repair added one Evaluator and zero Provider calls. V3 live validation stopped before video submission at image dependency503. Four red/green dependency propagation tests cover the resulting classification fix. Seven video tasks reconcile to$1.80 gateway-equivalent net, excluding other modalities. Accepted canonical/three rows/18 frames preserved; full checkpoint file changed only in rejected-action metadata. Whole-pack Task4 remains incomplete. See the linked evidence for exact counters and artifacts.

Additional live-evidence correction: the next v3 attempt made one image dependency call returning503, but no video calls. It exposed three spurious quality candidates from a cached rejection. The fix now propagates the four typed Provider dependency errors through keyframe generation and the action runner; four integration regressions first failed then passed. Three existing image-path fixtures had encoded HTTP errors as pose-quality failures and were updated to require the original provider_http_error while keeping their archive/no-sheet assertions. Genuine rejected-pose tests remain intact.
