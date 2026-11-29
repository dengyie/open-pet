# Video Frames and Desktop Motion Implementation Plan

> **For agentic workers:** Execute inline using the evidence-driven-bugfix workflow; preserve existing worktree changes.

**Goal:** Deploy Doro with video-derived temporal detail and actual desktop movement for locomotion and jumping.

**Architecture:** Keep the fixed Codex atlas as a compatibility format. Native OpenPet packages use a separate multi-row atlas per action with original video timing. A cancellable renderer motion controller moves the native window through the existing bounded IPC and restores jump landing position. Stationary working/review actions remain stationary.

**Tech Stack:** Node test runner, Electron, Sharp, existing ffmpeg decoder and matte pipeline.

## Global Constraints

- Reuse retained paid videos; no new model requests or video quality gate.
- Preserve original packages, source videos, current deployment rollback and unrelated edits.
- UTF-8 without BOM; remove each verified temporary working directory separately.
- Do not modify `cat_anime/` or the protected primary checkout.

### Task 1: Desktop motion and multi-row rendering

**Files:** `apps/desktop/src/shared/pet-action-motion.js`, `apps/desktop/index.html`, `apps/desktop/renderer.js`, `apps/desktop/src/pet/pet-pack/schema.js`, `apps/desktop/src/pet/pet-movement-policy.js`, associated shared/renderer/policy tests.

- [x] Reproduce stationary run/jump and loss of frames after atlas column 8.
- [x] Add a serial, cancellable motion controller; run uses horizontal delta, jump follows timed source trajectory (sine fallback for legacy packs).
- [x] Wrap frame addresses across atlas rows. Cancel movement on drag, scale preview and action changes; restore jump landing before a replacement action.
- [x] Permit bounded airborne movement with grounded mode while retaining screen/home bounds.
- [x] Run focused motion, renderer, schema and `tests/main/pet-movement-policy.test.js` regressions.

### Task 2: Native video package export

**Files:** `examples/plugins/creator-studio/lib/native-video-pet-builder.js`, `commands/export-bundle.js`, `scripts/rebuild-native-video-pet.js`, builder regression tests.

- [x] Reproduce the 4–8 frame compatibility ceiling with retained video fixtures.
- [x] Resolve previously selected candidate videos and verify their source hashes. Decode up to 24 frames per source second (maximum 120), preserving chronology and total duration.
- [x] Reuse matte processing, normalize body roots, and transfer jump trajectory to native motion metadata; mirror left-running frames individually after matting.
- [x] Publish native manifests and ZIPs with original timing, valid multi-row geometry, per-action source evidence and byte hashes. Default video export/import uses a cached native format; explicit Codex export remains available.
- [x] Run native-builder and command export/import regressions, including actual ffmpeg full-timeline evidence.

### Task 3: Local deployment and verification

- [x] Rebuild from the retained Doro videos, cleaning each action's working directory after its final atlas is written.
- [x] Back up settings and retain prior installed Doro packages; install through PetPackService with unique ID `doro-motion-full-20261119`.
- [x] Restart the local runtime; verify loaded frame counts, atlas row transitions, horizontal screen displacement and jump takeoff/landing/cancellation.
- [x] Record actual runtime measurements and link this plan from the generation documentation.

## Verification evidence

- Nine local actions contain 120 frames and preserve each six-second source duration.
- Actual Electron bounds: left running moved `x=1228` to `x=1152` in 900ms; jump moved `y=663` to `y=603`; rapid switch restored `y=663`; walking used `running-right` and moved 28px in 500ms.
- Deployment receipt, pre-change settings and runtime measurements: `~/Library/Application Support/ibot/deployment-backups/doro-full-timeline-20261119/`.
- Focused final verification: 150 tests passed; compatibility suite: 137 passed; renderer/package extended suite: 192 passed. Control Center production build succeeded.
- Playwright's bundled browser was absent. All 27 dashboard-browser cases passed with the existing local Chrome executable, without downloading another browser.

## Follow-up: fixed jumping body size

The installed jump atlas retained source zoom: alpha-visible subject height ranged from 64 to 101 pixels while idle stayed at 152–155 pixels. Electron bounds stayed fixed, locating the defect in video conversion. A synthetic regression reproduced jump heights of 91/182/91 pixels against an idle height of 162 pixels.

- [x] Normalize native jump frames proportionally to the idle clip's median normalized subject height; retain raw roots for desktop travel.
- [x] Expand the transparent canvas for wide poses and fit jump rendering by height so canvas width cannot shrink the body.
- [x] Invalidate old native playback caches with conversion version 3.
- [x] Rebuild the retained Doro videos, deploy locally and verify subject dimensions plus actual takeoff/landing.

Fresh verification: `doro-jump-fixed-20261119` is active locally. The 120 jump frames now have alpha-visible heights of 152–154 pixels, matching idle's 152–155 pixels. A 299×208 transparent jump canvas accommodates wide poses while renderer fit stays at 1 and user scale stays at 0.5. Runtime sampling recorded `y=663` → `603` → `663`; interrupting at `y=610` restored `y=663` and the original horizontal center. All nine actions retain 120 frames. Working decode/matte directories were removed per action; source videos and the prior installed package remain available.

Deployment settings backup, package hashes, frame dimensions and runtime samples: `~/Library/Application Support/ibot/deployment-backups/doro-jump-fixed-size-20261119/`. The new failing regressions pass; focused suite: 110 passed; compatibility suite: 68 passed; full core suite: 2914 passed, one skipped, zero failed. JS syntax, documentation drift and whitespace checks passed.

## Follow-up: jumping boundary continuity

The fixed-size atlas exposed a pose/detail seam: its low-detail first frame and different final facial pose were hard-cut against idle. Source root data also retained a small standing offset until a forced zero at the final frame. An automated fixture reproduced different idle/jump boundary pixels before conversion changes.

- [x] Capture the first normalized idle frame before its working directory is removed; reuse it at jump boundaries with centered transparent padding, without resizing it.
- [x] Blend short entry/exit segments in premultiplied-alpha terms, keeping the overlapping opaque body opaque and the background transparent.
- [x] Apply the same smoothstep envelope to boundary root displacement; preserve middle frames, frame count and total duration.
- [x] Invalidate old native playback caches with conversion version 4 and record the boundary policy in source evidence.
- [x] Keep non-looping playback completion in the sprite player; a fresh runtime repro showed the motion timer could preempt the canonical last frame. A regression reproduced the early idle switch, then verified the last frame receives its duration.
- [x] Deploy locally and verify idle boundary anchors, unaffected middle frames, fixed body size and native takeoff/landing.

Fresh package evidence: `doro-jump-smooth-20261119` preserves all 120 frames and six seconds; the 112 middle frames retain their visible content. Both boundaries match the idle anchor's alpha exactly; visible RGB differs by at most one channel unit after image alpha conversion. Entry and exit use 180ms smoothstep blends and the same root envelope. Installed runtime samples recorded `y=663` → `603` → `663`, and three samples of frame 119 already at `y=663`, followed by idle. Interruption also restores the original position; user scale remains 0.5 throughout.

Settings rollback, bundle receipt, asset comparisons and runtime samples are in `~/Library/Application Support/ibot/deployment-backups/doro-jump-smooth-boundaries-20261119/`. The earlier `doro-jump-fixed-20261119` installation is retained for rollback; every decode/matte working directory for this rebuild was removed after its final atlas was written.

Final verification after the timer fix: 2916 core tests passed, one skipped, zero failed. The targeted motion/renderer/builder suite passed 16 tests; export/import compatibility was verified in the preceding 31-test suite. JS syntax, documentation drift and whitespace checks passed.

## Follow-up: complete chroma matte cleanup

Observed current atlases contained bright enclosed green patches in hair loops plus compressed green contours across every action. Four legacy action sources lacked a matte reference, disabling enclosed-key removal; edge RGB distance also missed dark codec mixtures. The first repair removed the patches, but fresh full-atlas measurements exposed green reintroduced during frame resampling.

- [x] Add failing regressions for missing same-run reference fallback, compressed green outlines and post-resampling spill.
- [x] Reuse the verified idle reference for legacy candidates; preserve reference ownership/hash checks.
- [x] Decontaminate key-dominant source pixels only when the independent canonical lacks authored key-dominant colors; resolve partial edge coverage.
- [x] Apply reference-protected channel cleanup after resampling without changing resolved alpha; preserve authored green and source-alpha mode in regressions.
- [x] Rebuild all actions from retained videos with playback cache version 6; no new provider calls or video visual gate.
- [x] Verify all nine installed actions, jump continuity and local deployment.

Artifact verification scanned all 1080 frames: pixels with alpha >32 and green channel exceeding both red and blue by >12 fell from 769646 to zero. This measures the specific reported matte contamination, not a general video acceptance score. Nine actions retain 120 frames and six-second duration; jump subject height remains 152–154 pixels. A dark-background preview confirmed the enclosed green patches were removed. Focused matte/builder/export suite: 123 tests passed.

Local active pack: `doro-clean-matte-final-20261119`. All installed sprite hashes match the verified build. Jump travels from `y=663` to `603`, lands at `663`, and interruption restores `663`; frame 119 was sampled three times already grounded. Jump entry/exit alpha still matches the idle anchor exactly (visible RGB rounding difference at most one channel unit). Full core suite: 2922 passed, one skipped, zero failed; syntax, docs drift and whitespace checks passed.

Settings rollback, source hashes, before/after contamination counts and runtime samples: `~/Library/Application Support/ibot/deployment-backups/doro-clean-matte-20261119/`. Previous installed `doro-jump-smooth-20261119` is retained for rollback. Removed the verified superseded intermediate `runs/2026-11-13-doro/native/desktop-clean-matte-20261119` build (63077490 bytes) after final installation; source videos, final conversion and unique verification measurements remain. Final build has no remaining decode/matte working directories.

## Follow-up: preserve authored key colors

Four new failures reproduce deletion of connected green clothing, a brighter green accessory, faint alpha-12 green details and an exact foreground/key collision. Two runner failures reproduce the hard-coded green backdrop even for a green starting image.

- [x] Protect reference colors before edge traversal as well as enclosed cleanup; count every nonzero reference alpha and use a narrow key neighborhood when the reference shares the key channel.
- [x] Automatically choose green, blue or red matte from the identity and action-start palettes, preserving the default for existing nonconflicting pets. Carry the selected color through first-frame compositing, both prompt formats, task contracts, recovery evidence and native export.
- [x] Keep ambiguous same-color material rather than inventing a foreground mask. Source alpha remains authoritative; no video quality gate or paid regeneration.
- [x] Add regression coverage for green eyes, clothing, accessories, faint details, retained backdrop metadata and old-task recovery; invalidate native conversion caches.
- [x] Verify focused suites, existing Doro conversion compatibility, core runtime checks, syntax and live documentation; use only retained local media.


Fresh verification: 2934 core tests passed, one skipped, zero failed. Added failures now pass for connected green clothing, an enclosed green eye, brighter accessory colors, alpha-12 green detail, teal within the broad tolerance and exact key collisions. Automatic selection also counts a single alpha-1 green pixel and ignores transparent RGB. A real matte/normalization/native-atlas regression preserves green RGB and alpha while removing the selected blue backdrop. Both adaptive-blue and legacy-green paid-task recovery reuse their original prompt and task without a new submission. Extended host/recovery/export suite passed 263 tests before the final additional regressions; the complete core run includes those final cases.

Retained Doro source hashes and references were verified for all nine actions. One frame per action was decoded directly into memory and processed with the new code: the specific no-authored-green Doro spill count remained zero in each sample. This is a regression for that pet, not a general acceptance metric. No new media or model calls were used, and no duplicate full Doro package was built.

The local app was restarted normally and synchronized the updated managed Creator Studio plugin. Installed package hash equals the tested source hash; the original plugin code and settings are retained under `~/Library/Application Support/ibot/deployment-backups/authored-color-protection-20261119/`, with runtime and Doro sample receipts. Runtime still uses `doro-clean-matte-final-20261119`, all nine actions expose 120 frames and 8×15 atlas geometry, and scale stays at 0.5. Prompt version is `muse-i2v-v25`; native cache conversion version is 7. Syntax, TypeScript, Control Center build, docs drift and whitespace checks passed.

## Follow-up: freeze action palettes (2026-11-20)

The [action palette lifecycle review](../../pet-generation-review.md#action-palette-lifecycle-review-2026-11-20) reproduced deletion of action-only green accessories, inconsistent consecutive frames after a reference change, and palette replacement during processor migration.

- [x] Capture identity/matte/start bytes before dispatch and retain their exact visible color union as a compact PNG; use the captured start bytes for provider conditioning.
- [x] Resolve protection once per sequence and share it between source matting and final resampling.
- [x] Recover with the original hash-verified palette, prompt and backdrop; preserve old green-task processing and reject palette tampering before provider reads.
- [x] Preserve per-candidate palettes during processor migration and native atlas export; invalidate native conversion caches with version 8.
- [x] Verify real matting, normalization, candidate persistence, exported WebP pixels and paid recovery after the original start pose moves.
- [x] Run complete core verification and deploy the tested plugin locally with rollback and runtime evidence.

Final core verification: 2940 passed, one skipped, zero failed. Syntax/typecheck/build, docs checks and whitespace checks passed. Nine retained Doro source/reference bindings and one in-memory sample per action passed the specific matte regression. Local runtime keeps nine 120-frame actions, 8×15 atlases and scale 0.5; jumping moved y=663→603→663 and returned to idle. No new model calls, media downloads or duplicate Doro package were made. Rollback and verification evidence: `~/Library/Application Support/ibot/deployment-backups/action-palette-review-20261120/`.
