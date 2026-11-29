# Dynamic Pet Review and Storage Implementation Plan

> **For agentic workers:** Execute inline in the current isolated feature worktree. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Reclaim verified redundant local evidence, prevent repeated cache copies, and judge generated pets by recognizable identity and usable motion instead of rigid pixel/outline similarity.

**Architecture:** Keep raw paid sources and accepted outputs durable; decoded and matte working frames are regenerable. Separate technical failures from visual diagnostics. A versioned perceptual review policy retains overall80 acceptance, permits natural pose/rendering variation, and preserves prior evaluations rather than silently changing them.

**Tech Stack:** Node native tests, fs/sharp/ffmpeg, existing Creator Backend and visual evaluator.

## Global Constraints

- Work on `codex/acceptance-80-full-chain`; preserve other pending edits.
- No new media generation/download during this iteration; validate with retained Doro videos.
- Check exact paths, ownership, SHA-256 duplicates and recovery before removal; remove one exact directory per command.
- Preserve canonical, accepted frames, original paid videos, task receipts and unique evaluation records.
- UTF-8 without BOM. No commit, push or production deployment.

### Task 1: Immediate storage recovery and bounded archives

**Files:** Local `storage-cleanup-20261117/` manifests; `examples/plugins/creator-studio/lib/backend-runner.js`; `tests/examples/creator-studio-backend-runner-quality-first.test.js`.

**Interface:** `copyRepairEvidencePath` creates independent archive copies, using filesystem reflinks when available and omitting regenerable `video/decoded` and `video/<action>/alpha` directories. Raw sources, execution/receipt/prompt/reference files and final frames remain archived.

- [x] Inventory task storage and hash-check the old baseline's `repairs` and `candidate-archives` against retained originals.
- [x] Remove each verified redundant directory separately; record exact recovery sources and byte totals.
- [x] Extend the existing retry-archive regression with raw MP4/receipt and decoded/matte cache fixtures; require durable files present and cache directories absent.
- [x] Add the bounded filter and `mode: fs.constants.COPYFILE_FICLONE` to the archive copy; verify changing current files cannot change archive contents. (This filesystem reports ENOSYS for reflinks, so the normal independent-copy fallback remains necessary.)
- [x] Permit legacy repair-archive cache cleanup only when archived and original candidate manifests bind the same task and retained source video SHA-256.
- [x] Run the Backend runner suite and recheck canonical/accepted frame hashes.

### Task 2: Dynamic technical QA and fitting

**Files:** `sprite-candidate-qa.js`, `video-action-runner.js`, `video-stabilizer.js`, `video-matte-pipeline.js`, `quality-first-action-runner.js`, `full-pet-row-qa.js` and their existing Node tests under `tests/examples/`.

**Interfaces:** QA returns `{ok, failures, warnings, metrics}`. Missing/empty/corrupt assets remain failures. Pose-dependent descriptor distance, silhouette scale, anchor jitter and pixel-mask changes become warnings for semantic review. Sequence fitting uses one bounded scale across all frames, with safe margins and the original relative trajectory; it never stretches each frame independently.

- [x] Reproduce false hard rejection with articulated/color-shifted frames and a broad jump silhouette using deterministic fixtures.
- [x] Preserve descriptor and mask metrics as warnings; pass usable frames to visual review and retain warnings in candidate records.
- [x] Fit the complete visible sequence inside the runtime cell; record any source-border contact for visual completeness review.
- [x] Run video, row-QA, candidate-QA and action-runner regressions; confirm technical failures still block and motion/pixel metrics reach semantic review as diagnostics.
- [x] Keep pixel-difference, frame-uniqueness, silhouette-motion and identity-distance metrics out of the hard acceptance boundary; whole-sequence visual review retains confidence 0.80 and overall score 80.

### Task 3: Versioned perceptual review and retained-source verification

**Files:** `apps/desktop/src/services/hatch-pet-sprite-evaluator.js`, `examples/plugins/creator-studio/lib/host-model-bridge.js`, evaluation evidence recorder and existing evaluator/Host tests; linked Doro and generation documentation.

**Interface:** New reviews identify policy `dynamic-perceptual-v1`. Review prompts explicitly allow articulation, self-occlusion, hair/fur movement, modest squash/stretch, lighting and background variation. Overall score80 remains required; cosmetic cross-frame/style/outline findings are diagnostics. Wrong identity, unusable/missing action, materially incomplete subject and blocking defects still prevent acceptance. Cache identity includes the review policy, retaining old verdicts at their original paths.

- [x] Add failing tests for natural variation, major cosmetic warnings, true semantic failures and different-policy cache reuse.
- [x] Implement the policy, record it with each gate and use separate evidence paths for the new policy.
- [x] Reprocess retained Doro video locally through fitting/matting/QA; perform semantic evaluation if the real evaluator is available, with zero video Provider calls.
- [x] Run focused tests, syntax/build, docs checks and diff checks. Report logical duplicate bytes removed, verification outcomes and remaining limitations.

### Follow-up: user-requested storage and dynamic QA audit (2026-11-18)

- [x] Align prepared-pose reuse with the recorded dynamic-perceptual policy. Reproduce a passed overall80 pose with cosmetic major findings being refused by the legacy per-dimension reuse check; retain strict historical-policy checks and immutable evidence verification.
- [x] Re-audit historical baseline candidate copies against retained live candidates; existing ledger proves 1,057 exact duplicate targets were removed and retained sources reverified. Keep ambiguous unique evidence; re-run focused QA, reuse and storage regressions without downloading media.

- [x] Reproduce the remaining small-jump and skipped-grounding false rejections in `creator-studio-sprite-candidate-qa.test.js`; keep blank/suppressed frames blocking. Move those geometry-only failures to warnings in `sprite-candidate-qa.js`.
- [x] Inventory existing repair snapshots against retained originals by resolved path, ownership, file length and SHA-256. The old 14-target manifest was stale and every listed subtree was already absent; do not delete a substitute target. Record fresh disk/candidate-cache inventory in the linked review.
- [x] Verify video task reuse boundaries, automatic working-frame cleanup, dynamic semantic acceptance and remaining technical rejection boundaries with focused local regressions. Update the existing linked review with current results. Do not generate or download media for this audit.
- [x] On the subsequent user-authorized Muse retest (2026-11-18), run one official Backend `jumping` retry, record the honest 66-point identity-drift rejection and 6/9 package state, and verify automatic deletion of 23,595,508 bytes of decoded/alpha caches while retaining raw MP4s, receipts, normalized frames and review evidence. Fresh video-runner and working-storage regressions passed108/108; see the linked Doro acceptance record.
- [x] Re-audit the 2026-11-17 duplicate-media manifest against the live Doro data without dispatching generation or downloads. Skip14 stale targets; re-hash and remove1,822 exact historical jumping repair subtrees against retained candidates, removing8,865,776,741 logical bytes across42,621 files. Preserve source videos, receipts, unique candidate/evaluation evidence and accepted assets; record per-target verification and removals in the isolated storage-cleanup ledger.
- [x] Add evaluator regressions for canonical, background, grounded-action, airborne-action and final-package reviews to assert perceptual matching, tolerance of natural background/render variation and the unchanged overall80 floor. Correct live generation guidance so low-motion sequences reach semantic action review and file-integrity hashes are not treated as visual scores. The combined storage/video/QA/evaluator set passed172/172; `npm run check:syntax`, `npm run check:docs-drift` and `git diff --check` passed.
