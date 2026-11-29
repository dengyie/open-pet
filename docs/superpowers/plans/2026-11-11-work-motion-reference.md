# Work Motion Reference Implementation Plan

> **For agentic workers:** Execute inline using the evidence-driven-bugfix workflow and the existing isolated acceptance instance. Do not dispatch subagents.

**Goal:** Give work image-sheet generation a QA-approved contact/lift contrast instead of six copies of one contact pose.

**Architecture:** Keep the full canonical image on the left of the reference board. Place one contact pose and one independently prepared lift pose on the right. Reuse the existing keyframe QA, single-image Provider dispatch, candidate evidence, and unchanged action/final gates.

**Tech Stack:** CommonJS, Sharp, Node native tests, existing Creator bridge.

## Global Constraints

- Work in `codex/running-rig-readability`; preserve unrelated changes.
- Do not install while an isolated Job or budget reservation is active.
- Change only the work image binding; preserve video and accepted review bindings.
- Keep both pose sources and board hashes in candidate evidence. A rejected peak stops before any sheet dispatch.
- Never promote diagnostic output or change acceptance thresholds/checkpoints.

### Task 1: Bounded board and preparation regressions

**Files:** `examples/plugins/creator-studio/lib/action-reference-board.js`, `host-model-bridge.js`, `action-semantics.js`, `provider-image-prompt-clauses.js`; their existing tests.

- [x] Add a pixel regression using red contact and blue lift fixtures. Assert canonical bytes unchanged on the left and distinct source hashes/regions on the right.
- [x] Add a resolver regression asserting one memoized start-dependent peak request, canonical quality reference, explicit below-chin lift, and rejection propagation.
- [x] Run the tests before implementation and retain the failures.
- [x] Implement `createWorkMotionReferenceBoard({dataDir, canonicalPath, contactPath, liftPath, outputPath, metadata})` with exact inside-dataDir validation and a1536×1024 board. Contact occupies the upper512×512 right region; lift occupies the lower region.
- [x] Implement `createWorkPeakReferenceResolver({dataDir,run,settings,action,canonical,resolveStart,generateKeyframe})`, caching a single Promise. Use the prepared start for generation, canonical for identity QA, and `keyframeRole:'peak'`. Reject unsuccessful preparation.
- [x] Make work peak wording request one paw-height clearance below the chin. Keep start contact wording and accepted review unchanged.

### Task 2: Wire and verify the real path

**Files:** `host-model-bridge.js`, `docs/pet-character-generation.md`, `docs/HANDOFF.md`.

- [x] In the image work path, resolve the peak after the start, build the motion board, retain both pose artifacts, and use matching typed region descriptions. Increment only work image binding13→14.
- [x] Run board, host, semantics, prompt, anchor, runner and orchestrator regressions, then syntax/typecheck/build and docs drift.
- [x] After the current right Job terminates, verify ledger/no reservations and all five checkpoint entries/30 accepted frame hashes. Save terminal evidence before installing exact verified files.
- [x] Fresh preflight, one work retry (admitted52be3990), follow to terminal, inspect actual128px output and unchanged gates, record ledger and preservation again. Rejected: lift cells2/4 swap the moving side and resemble a wave; terminal ledger176/1/136, five checkpoints/30 frames preserved. Continue the goal.

## Evidence

- Preceding real work image13 Job `a94dd02c-50db-4345-be9e-4ec4da582ea8`: three technical passes, final repair readability64/overall75 rejected. Its contact sheet repeats a holding pose, while the reference grid contains six copies of the contact keyframe.
- Terminal ledger Provider162/Planner1/Evaluator128; five checkpoints/30 frames verified in `image-work-amplitude-terminal.json` under the isolated instance.
- Dual-pose terminal evidence: `image-work-motion-reference-terminal.json`. Candidate records prove the new contact/lift board was actually dispatched, with both pose source hashes. The compiled sheet prompt still globally required screen contact despite lift beats; a failing regression reproduces the contradiction.
- Follow-up work image15 defers hover/contact to individual cell beats, preserving keyframe wording, all frame phases and gates. Regression red→green; host/prompt/anchor/board/runner/orchestrator108/108 plus syntax/typecheck/build passed. `work-phase-conflict-resume-baseline.json` records exact installed sources, backups and the176/1/136 baseline. Admission `58841501-b9a2-4e90-aede-9528990f40ae` terminated rejected at182/1/140; scores79/74/79/76, five checkpoints/30 frames preserved. The prompt conflict is corrected; artistic work acceptance remains open. Model comparison and authorized budget extension outcomes are recorded in the latest `docs/HANDOFF.md` entries.

### Task 3: Prepared motion sequence as bounded work repair

**Evidence:** Sheet image15 still fails readability despite both valid pose sources being retained. Repeated full-sheet generation changes limbs/texture and does not consistently realize its requested sequence. Use the two actual generated poses as the repair's motion sources instead of deforming a tablet or requesting another sheet. The existing source-rig provenance, technical QA, temporal QA and visual/final gates remain authoritative.

**Files:** `canonical-support-rig.js`, Host integration; existing support-rig/Host tests. Add optional `peakReference` for running only. Retain immutable copies of contact and peak in the manifest, validate both hashes on restore/export, and compose registered contact/lift/contact/lift/contact/contact phases without invented pixels or local deformation. Use one contact-based uniform scale and fixed lower-center placement for both sources. Do not alter existing video work deformation or accepted review.

- [x] Failing regression: work sequence consumes two different source poses, preserves schedule and loop, exports both sources independently, rejects altered peak and rejects unsupported action/identical sources.
- [x] Implement optional prepared-work-motion rig and image-work reason-directed repair, memoizing peak preparation. Initial paid sheets remain the existing candidate pool; one repair uses the prepared sources with no additional Provider call. Work image16 binding only.
- [x] Host regression must prove both sources are in repair artifacts, only two initial sheet dispatches, an audited repair still rejected by the original visual gate, and no modification of accepted row versions.
- [x] Run focused rig/Host/runner/provenance/export regressions, syntax/typecheck/build/docs; install only after terminal195/1/144 and preservation checks.165/165, zero skips; evidence in `work-sequence-{red,green,syntax}.log` and `work-sequence-resume-baseline.json` under the isolated root.
- [x] Fresh preflight, one work retry; follow to terminal and verify frames/checkpoints/accounting. Admitted `f0e9724f-0e50-4422-b37f-275b751d2764` at16:04Z, stopped on504. Same-source retry `1352b1f3` reached the visual gates and rejected; terminal202/1/148 and all30 accepted frame hashes preserved. Continue investigation in Task4.

### Task 4: Preserve canonical appearance during lift preparation

**Evidence:** The first sequence Job stopped on upstream504 at197/1/144. Same-source retry `1352b1f3` reached the original visual gates: sheets79/77/79 and prepared repair69, with style67/crossFrame67/readability65. The repair actually consumed the retained contact/lift hashes. Lift generation received only the generated contact image; canonical was used for deterministic mask QA, which does not supply canonical pixels to the Provider. This compounds rendering and shape drift before sequence assembly. `image-work-prepared-sequence-retry-terminal.json` records202/1/148, no reservations and all30 accepted frame hashes intact.

**Minimal change:** Supply one canonical-primary/contact-secondary conditioning board to work lift generation, with typed region authority in the compiled keyframe prompt. Keep appearance narrative empty to avoid restoring the old resting-pose conflict. Retain this board and its metadata with every sheet and prepared repair. No thresholds, source-rig transforms, video/review bindings or accepted checkpoints change; image work17 only.

- [x] Red regression proves peak dispatch includes full canonical pixels, contact pose, matching typed regions, hashes and immutable candidate artifacts.
- [x] Add the bounded two-source board and wire keyframe compilation through primary/fallback/soft retry.
- [x] Run board/Host/prompt/provenance regressions and syntax/typecheck/build/docs checks.164/164, zero skips; one new soft-retry fixture initially lacked the production work action name and was corrected, then the complete suite passed.
- [x] Install after terminal/no-reservation/preservation checks, admit one fresh work Job, follow to terminal and record acceptance/accounting. Installed hashes/backups in `work-peak-canonical-resume-baseline.json`; admitted `8d43e317-1411-4eb3-b08c-fc6ee71cec49` at16:39Z. Rejected: sheets82/81 and repair76; terminal207/1/151, failures30, no reservations and30 accepted frame hashes intact. Canonical peak conditioning improved some scores but did not establish artistic acceptance.

### Task 5: Preserve reference pixels within the existing upload byte budget

**Evidence:** Actual659385-byte canonical,834321-byte contact and869313-byte peak board all exceed the image transport's512KiB trigger. The request path unconditionally downsamples them to768 and encodes lossy WebP85. Lossless WebP at the original1024/1254/1536 dimensions produces316746/415694/451662 bytes respectively, under the existing512KiB budget, with zero visible RGBA mismatches. The full-resolution canonical prepared by Task4 was therefore lost again at the upload boundary.

**Minimal change:** For compressed references within1536×1536, try lossless WebP first. Use it only when it fits the existing512KiB byte budget; otherwise retain the current768px lossy fallback. Keep tiny references unchanged and do not mutate source bytes. Verify actual multipart image dimensions, visible pixels, filename/MIME and transport SHA. No new settings, upload limit increase or art threshold changes. Advance image work18 only for the next trial; accepted rows remain reusable.

- [x] Failing multipart regression reproduces needless pixel loss, with source integrity and hash assertions.
- [x] Implement bounded lossless-first normalization and retain noisy/large-reference fallback coverage.
- [x] Verify model service, Backend image route and Host boundaries, syntax/typecheck/build/docs.77/77 model/Backend and53/53 Host, zero skips.
- [x] Safely restart the isolated Host to load the service only after no active Job/reservation, preserve settings/ledger/checkpoints, then run one fresh work admission to terminal. Host29258→1995 ready/resident, ledger bytes identical, settings only plugin package metadata/store version changed; all30 frame hashes preserved. Fresh preflight admitted `6218961a-bff8-4378-9455-90eb4b7d4cc9` at17:10Z; terminal rejected with211/1/153, failures30, no reservations. Sheets79/18; repair fails body-scale CV0.08122 before Vision. Complete source canvases are equal1254px but contact/lift bounds have height959/1134, revealing18% framing growth that the current shared raw-pixel scale preserves. Investigate bounded source registration and semantic checks before another paid trial; transport integrity alone cannot pass art gates.

### Task 6: Align evaluator regions with the actual transmitted image

**Evidence:** Before modifying source-pose geometry, audit the anomalous18-score board. The retained action board is2048×1536; `encodeEvaluatorBoard` sends1536×1152 JPEG, but `createSpriteEvaluatorRequest` copies original region coordinates unchanged. Bottom-row/detail and right-hand runtime regions consequently extend outside the transmitted image. This is a deterministic coordinate-contract defect independent of the subjective score. Runtime wording also incorrectly claims unchanged128px regions after the board has been reduced.

**Minimal change:** Map source rectangle edges to the actual encoded image dimensions, preserving shared edges and IDs. Include both source and encoded dimensions in bounded evaluator text, reject invalid input rectangles before dispatch, and describe runtime source pixels together with whole-board resizing accurately. Keep all art thresholds and raw board/evidence hashes. Do not rescore the existing rejected board; evaluate only a fresh generated candidate after the fix. Defer source registration until trustworthy new evaluation evidence is available. Image work19 only; accepted row bindings remain unchanged.

**Files:** `apps/desktop/src/services/hatch-pet-sprite-evaluator.js`, its service tests, Host work binding/test, this plan and current handoff.

- [x] Red regression verifies colored regions against decoded transmitted JPEG, including odd-size rounding, bounds, IDs, thresholds and unchanged source hashes.
- [x] Implement encoded geometry and bounded coordinate mapping; fix the invalid128px fixture used by the previous coordinate-copy test.
- [x] Run evaluator/service/Host/board regressions and syntax/typecheck/build/docs checks.
- [x] Restart isolated Host after terminal/no-reservation/preservation checks, admit one fresh work candidate pool, inspect actual inputs and follow to terminal. Preserve211/1/153 accounting and all30 accepted frames.

Verified evaluator/service/Host161/161 and board10/10, zero skips; syntax/typecheck/build/docs/diff passed. Retained-board deterministic audit confirms6→0 out-of-bounds regions, zero paid evaluations. Safely restarted isolated Host1995→68100 with identical211/1/153 ledger, semantic settings and30 accepted frame hashes. Fresh preflight admitted `creator.workflow:540bb029-f45a-4527-86e0-dc8f96881176` at18:07Z; follow `image-work-evaluator-geometry-job.json` to terminal before marking the final checkbox.

Terminal `540bb029` rejected sheets70/83 and repair77 (crossFrame76/readability68). Ledger215/1/156, failures30, no reservations; all30 accepted frames intact. Fresh evaluator/service/Host/board86/86 and docs drift pass. No artistic acceptance follows from the coordinate repair.

### Task 7: Register stationary work sources before sequence assembly

**Evidence:** Retained repair from lossless Job has equal1254px canvases but body heights959/1134; applying one raw-pixel scale yields body-scale CV0.08122 and a technical rejection. The fresh geometry Job's repair reaches Vision but still visibly changes full-body size between contact and lift (crossFrame76). Independent Provider framing is not a shared anatomical coordinate system. Feet remain grounded and head height is stationary in this action; only the task appendage should move.

**Minimal change:** For prepared work only, use bounded per-source uniform scale to match the contact subject height and a shared bottom baseline. Preserve aspect ratio and original source bytes, with no limb deformation. Reject a correction outside0.8–1.25 rather than masking a different body. Record registration policy, target height, bounds and both actual scales in the manifest. Keep initial sheet generation, semantic requirements, technical/temporal/visual/final gates, video/review and accepted bindings unchanged. Work image20 only. A fresh candidate pool must establish artistic acceptance; offline replay only diagnoses geometry.

- [x] Add a failing enlarged-source fixture asserting stable silhouette height/baseline, original source hashes, recorded transforms and rejection of excessive correction.
- [x] Implement bounded registration in prepared work assembly; advance only image work binding.
- [x] Verify rig/Host/provenance/export tests, syntax/typecheck/build/docs; replay retained sources for deterministic geometry evidence without a paid rescore.
- [x] Install after terminal/no-reservation/preservation checks, fresh preflight and one new work trial to terminal; inspect original gates and account for usage.

Red fixture379/440px; real retained-source audit bodyScaleCv0.08122→0, baseline drift→0 without paid evaluation. Rig32/32, Host/runner77/77, atlas/orchestrator34/34; zero skips, syntax/typecheck/build/docs/diff pass. Isolated Host68100→96263; identical215/1/156 ledger, semantic settings and30 accepted frames. Fresh preflight admitted `creator.workflow:9ff8d0c4-e1a9-491f-8cd5-48589a5f7886` at18:26Z; follow `image-work-registration-job.json` to terminal.

Task7 terminal `9ff8d0c4` remains rejected: first sheet detached contamination, second79, registered repair81 with action/cross-frame defects. Ledger219/1/158, failures30, no reservations, all30 accepted frames intact. Registration fixes geometry, not semantic source acceptance. Fresh unchanged jumping route admitted `971385fa-c264-41b7-a777-8159c8bfac74` to test the global evaluator geometry fix independently; no installed-source edits while it runs.

### Task 8: Keep complete lift semantics within the existing directive bound

**Evidence:** Actual retained peak prompt truncates the281-character pose directive at240 characters, ending `same rigid t`. Its final gaze-down and feet-planted instructions never reach CHANGE or ACTION PLAN. Source images still look toward the viewer, and latest repair81 remains action-unreadable. This is a deterministic prompt-contract loss, independent of subjective art scores.

**Minimal change:** Shorten the work lift directive to fit240 characters while retaining specified side, height, screen interior, chin limit, visible air gap, downward pads, gripping appendage, fixed rigid tablet, downward gaze and grounded feet. Keep the existing bound and all thresholds. Verify normal compilation, alternate model fallback and soft identity retry. Work image21 only; do not change video/review bindings or accepted rows. Do not install until active jumping Job is terminal.

- [x] Add failing final-prompt regression for both sides/models and fallback/soft-retry paths.
- [x] Shorten the work lift directive without removing requirements or raising the bound.
- [x] Run prompt/Host/service boundary checks and syntax/typecheck/build/docs; install with preservation snapshot after terminal.
- [x] Admit one fresh work candidate pool and follow to terminal, retaining source and accounting evidence.

Normal/fallback/soft-retry red→green:105/105, zero skips; syntax/typecheck/build/docs/diff pass.224-character directive keeps every required semantic. Jump terminal222/1/160 and all30 accepted frames verified before installation. Isolated Host96263→27894 with unchanged ledger/semantic settings; fresh preflight admitted `creator.workflow:a5bc82d2-9945-458c-8c59-a2f141ae3057` at18:48Z. Follow `image-work-directive-job.json` to terminal.

Task8 terminal `a5bc82d2`: sheets74/53, repair82; repair identity93/style93/crossFrame94/crossAction90/smallScale83 pass, actionReadability71 and overall82 fail. Ledger226/1/163, failures30, no reservations and30 accepted frames intact. Prompt truncation and geometry defects are fixed; generated task/gaze semantics remain unresolved. Fresh directional geometry trial `2bb5221b-97e5-4aa0-bcef-d85f2d466c0a` admitted18:58Z; no further source or installed changes while active.

## Current settled outcome after Task8

Fresh directional geometry trial `2bb5221b` passes right candidate2 (overall94/readability94/no defects) and its audited mirror passes left. Individual acceptance is now7/9; `accepted-actions-after-directional.json` preserves seven checkpoint hashes and46 frame hashes. All subsequent admission/restart/terminal checks must verify this baseline. Work and jumping remain individually rejected. Final package still rejects right/left/review readability/cross-action consistency and review style (distinctness68/crossAction72/style82/overall74). Do not substitute row acceptance or a partial package for full9/final/export acceptance. `evaluator-registration-directive-continuation-settled.json` records229/1/166, failures30, no reservations, Host27894 ready/resident, source hashes and46 accepted frames. This continuation adds18 Provider attempts/13 evaluator calls; monetary charges remain unverified. No active Job or installed-source discrepancy remains.

### Task 9: Put the work interface on the visible screen

**Evidence:** Work image21 repair retains identity93/style93/crossFrame94 but actionReadability71. Its retained contact/lift sources put the two dark interface bars on the front edge of a thick tray-like tablet, leaving the cream screen blank. Actual compiled ACTION PLAN says only `Two chunky dark interface bars`, without assigning them to the screen surface. The screen is the declared task target; the missing location is a prompt ambiguity, not evidence that stronger wording will necessarily pass art gates.

**Minimal change:** Work-only held-tablet wording explicitly puts both dark bars on the cream screen surface, keeps the front edge/frame plain, and puts contact/lift over those on-screen controls. Retain object dimensions, identity locks, two-tap phases, source registration and every gate. Review tablet prompt remains byte-identical. Image work22 only. Verify final start/peak/sheet requests and alternate-model compilation. Install after confirmed terminal state and46-frame preservation, then one fresh work pool; no rescoring unchanged rejected evidence.

- [x] Red final-prompt regression across start/peak/sheet and model variants; retain review prompt baseline.
- [x] Implement localized screen/control placement and advance image work22 only.
- [x] Run prompt/Host/rig boundaries and syntax/typecheck/build/docs; install with ledger, settings, source and46-frame snapshots.
- [x] Fresh readiness and one work admission to terminal; inspect actual new source/control placement, original gates and accounting.


Task9 settled: prompt/Host106/106, rig32/32, zero skips; syntax/typecheck/build/docs/diff pass. Six review prompts byte-identical. Safe isolated Host27894→96872 preserves229/1/166, semantic settings and46 frames. First admission `ddba29e1` returned503 before new artistic evidence. Same-source retry `91b58088` produced fresh sheets31/32 and prepared repair51, all rejected by original gates. Controls appear on-screen in actual sources, but identity/style/readability drift remains. Settled234/1/170, failures31, no reservations and46 frames verified. Screen placement ambiguity is fixed; work art acceptance remains open.

### Task 10: Register the official jump's grounded phases to one support baseline

**Evidence:** Retained image12 jump candidate2 scores84, with a major unreadable landing (frame4). Actual128px alpha bounds end at y118/118/99/108/108 in frames1–5: landing and recovery float10px above anticipation. `processSpriteSheet` preserves each cell's center even for known grounded phases, so raw sheet framing becomes a different ground plane. Its metric reports raw trajectory but does not emit actual output trajectory. A shared trajectory translation cannot eliminate relative offsets among grounded phases.

**Minimal change:** Only for the registered `jumping-five-phase-v1` five-frame action under action-relative-root, ground phases0/3/4 share the first pose's support-bottom baseline; prefer the standard90% runtime baseline when the whole trajectory fits. Use uniform whole-pose translation only, preserving body size and airborne relative placement. Bound each extra grounded-phase correction to16 runtime pixels (one eighth of the128px cell); larger corrections remain visible and fail technical QA rather than teleporting an airborne source into contact. Record policy, baseline, corrections, rejection flags and actual output trajectory. Generic/unregistered jumps retain the existing shared-offset behavior. Video/rig paths and all existing thresholds remain. Image jump13 only; seven accepted bindings stay unchanged.

- [x] Red regression checks actual exported pixel baselines, unchanged source hash/body dimensions, airborne progression and generic-path preservation; excessive correction must fail QA.
- [x] Implement bounded registered grounding, audited metrics/output trajectory and specific technical refusal.
- [x] Run processor/QA/Host/rig regressions and syntax/typecheck/build/docs; offline retained-source replay proves geometry without paid evaluation.
- [x] After active work Job terminal, preserve46-frame baseline/settings/ledger and install verified files; fresh jump pool to terminal.

Task10 verification: actual-pixel red→green; processor/QA/Host/runner99/99 and rig/atlas/orchestrator66/66, zero skips. Syntax/typecheck/build/docs/diff pass. Retained-source offline diagnostic changes bottoms118/118/99/108/108→114/114/95/114/114, with10px landing/recovery correction, unchanged source hash and passing technical QA; no paid rescore. Work Job confirmed terminal before installation. Isolated Host96872→44247,234/1/170 ledger bytes, semantic settings and46 accepted frames unchanged (`jump-grounding-resume-baseline.json`). Fresh preflight admitted `creator.workflow:e2de4fac-bd5e-4bcc-9499-4320600ac2e9`, `image-jump-grounding-job.json`, watcher62907. Follow to terminal; no concurrent admission or installed-source change.

### Task 11: Visually approve work source poses before using them as conditioning

**Evidence:** Work22's retained source contact/lift pass `evaluateActionKeyframeQuality`, which measures composition/color/mask descriptors only. Fresh sheet1/2 score31/32 and prepared repair51; the repair retains exactly those source pixels, yet style/readability fail. The preparation API's `ok` is therefore technical approval, not proof of canonical identity/style. Continuing from a visibly drifted contact also conditions the lift and every sheet on that drift.

**Minimal change:** For image work only, after technical source approval and before downstream dispatch, compare each fresh contact/lift against the accepted canonical using the existing canonical visual thresholds and budgeted evaluator. Add a bounded, code-owned pose intent describing authorized articulation/gaze/tablet changes, keeping identity/style gates unchanged. Reject missing/unavailable/rejected visual approval; retain source hashes, board, complete verdict and evidence in candidate artifacts. Review/video/jump/gait paths remain unchanged. Image work23 only. This gate prevents propagation; it does not promise a passing new source.

- [x] Reproduce technical-pass/visual-reject propagation with a failing resolver regression; test pose-intent dispatch and original thresholds.
- [x] Implement image-work source review and hash-bound evidence, fail closed before lift/sheets.
- [x] Run affected Host/evaluator/runner tests and syntax/typecheck/build/docs; preserve46 frames and accounting before installation.
- [x] After active jump pool terminal, install verified files and follow one fresh work admission to terminal.

Task10 settled: first fresh Job `e2de4fac` rejected sheet1 bodyScaleCv0.08069, sheet2 grounding correction above16px, and rig actionReadability42/overall72. Second fresh pool `92286c40` stops on technical start-pose rejection before sheets; its retained actionResult belongs to the first pool and is not new candidate evidence. Ledger238/1/171, failures31, no reservations,46 frames preserved. Geometry repair is verified; jump art acceptance remains open.

Task11 verification/install: red resolver regression proves technical approval previously propagated despite visual rejection. Host/evaluator/runner/orchestrator116/116, service/bridge/rig117/117, zero skips; syntax/typecheck/build/docs/diff pass. Actual dispatched canonical evaluator retains all original thresholds, typed pose intent, hash-bound board/verdict artifacts, no paid unchanged-board retry and budget-error identity. Safe isolated Host44247→76807 retains238/1/171 ledger bytes, semantic settings and46 frames. Fresh preflight admits `61eb477c-71cc-459e-b30c-70d772c0fa67`, `image-work-source-review-job.json`, watcher67526. Follow terminal before further installed-source changes.

Task11 real source gate: `61eb477c` rejects fresh contact identity85/silhouette79/style94/overall85 before lift or sheets. Second fresh source `fd0a38dd` rejects identity87 with silhouette91/style94/overall88; all original canonical thresholds/defects remain. Ledger240/1/173, failures31, no reservations and46 accepted frames intact. The stored work22 actionResult is prior evidence, not a work23 candidate. A third fresh source pool `eadb3bb3-a814-4e98-b531-91701c900265` is active (`image-work-source-review-pool3-job.json`, watcher59172); do not duplicate or alter installed source.

Task11 third source pool `eadb3bb3` is terminal: contact passes original source gate (identity95/style96/overall94), lift fails overall87 plus action-unreadable. No sheets generated. Ledger242/1/175, failures31, no reservations,46 accepted frames unchanged. Both exact third-pool pose PNGs are independently archived in `work-source-review-pool3-retained-poses.json`; the contact is a source approval, not action acceptance. Follow-up red regression shows rejected preparations previously retained only board/verdict while shared Provider source paths can overwrite. The source reviewer now retains hash-addressed original pose PNGs before review and uses retained bytes for approved conditioning, including rejected and unavailable preparations. Verification/install pending below; no new paid trial required for this byte-retention correction.

Task11 retention verification/install settled: red source-retention regression→116/116 green, zero skips; syntax/typecheck/build/docs/diff pass. Safe isolated Host76807→17960 preserves242/1/175 ledger bytes, semantic settings and46 frames, exact installed/source hashes (`work-source-retention-resume-baseline.json`). No fresh art call is needed for this evidence-only correction; all three source trials remain honestly rejected. Full continuation evidence is `work-screen-jump-grounding-source-review-settled.json`. No active Job, watcher, admission or source discrepancy remains; seven-action/full/final/export gaps remain open.

### Task 12: Preserve work anatomy without forcing greeting pads into view

**Evidence:** Direct inspection of third-pool source PNG39d194 shows a screen-contact forepaw, a left tablet-edge grip and another white/orange appendage over the left rim. Its positive canonical verdict does not resolve the observed possible extra forepaw. Lift b4fbd5 visibly exposes the pink underside to the viewer despite requiring pads toward the screen. Compiled work PRESERVE still demands every reference-visible identity-bearing feature remain recognizable, including greeting pads, without allowing articulation to hide them. Work's source reviewer does not explicitly trace appendage count.

**Minimal change:** Work-only preservation allows natural self-occlusion of pads while retaining complete original anatomy; contact/lift/sheet clauses explicitly orient the back toward the viewer, with underside hidden, and forbid extra holding/resting appendages. The work source evaluator explicitly counts/traces support/task appendages and flags additions as identity drift. All current thresholds remain. Image work24 only; no cached/manual promotion of the questionable contact. Review/video/other rows unchanged.

- [x] Failing compiled-prompt regression for contact/lift/sheet, alternate models and preserved review prompts; evaluator regression for exact anatomy guidance/current thresholds.
- [x] Implement localized preservation/orientation/count semantics and work24 binding.
- [x] Run prompt/Host/evaluator/service tests, syntax/typecheck/build/docs; safely install after242/1/175 no-reservation/46-frame checks.
- [x] Fresh work trial to terminal, inspect actual anatomy and pads, record evidence/accounting without promoting source-only scores.

### Task 13: Supply an articulated airborne reference for image jumping

**Evidence:** Jump13's retained repair board d51aa9 and manifest b7cd8e score readability42/overall72. Its five transforms reuse one grounded crouch, with only whole-body lift and lower16% vertical rescale. Apex feet retain their planted silhouette. Image sheets likewise receive a grid of repeated crouches, with no visual example of folded airborne supports.

**Minimal change:** Prepare one technically approved jump apex from a canonical-primary/crouch-secondary board, specifying folded existing support limbs and unchanged skull/torso dimensions. Build the sheet board with full canonical left, crouch upper-right, apex lower-right; bind both source hashes and conditioning board evidence. A rejected apex stops before sheets. Image jumping uses Provider-generated repair sheets to realize all five phases; do not substitute the known unarticulated crouch rig. Existing video rigs, work24, accepted rows and all thresholds stay unchanged. Jump image14 only.

- [x] Red board/resolver/real-dispatch regressions for distinct crouch/apex, canonical authority, failure propagation and Provider repair.
- [x] Implement bounded two-pose board, apex resolver/prompt and jump14 wiring; retain all source/evidence hashes.
- [x] Run board/Host/runner/rig/orchestrator tests, syntax/typecheck/build/docs; install after active work terminal and accounting/preservation checks.
- [x] Fresh jumping admission to terminal; inspect pose progression and unchanged gates; record accounting and46-frame preservation.

Task12 settled: red compiled-prompt/evaluator failures→132/132, service/anchor84/84, zero skips; syntax/typecheck/build/docs/diff pass and6 review prompts byte-identical. The new orientation clause initially exceeded the existing1600-character motion clause, reproduced by the retained blink/wink test; separated bounded clause resolves it without widening limits. Isolated Host17960→50479 preserves242/1/175, semantic settings and46 frames. Fresh sources `217f37ea` reject identity86/overall85 and `1aca2c0f` reject overall78/action-unreadable/cross-action; both stop before lift/sheets. Ledger244/1/177, failures31, no reservations,46 frames preserved. Latest original contact has only two forepaws; absence of the previously suspicious third paw is not complete artistic acceptance.

Task13 verification/install: board/resolver red→green; retained-silhouette red→green; board/Host/prompt/runner/orchestrator/rig/renderer152/152 and final board/Host/prompt78/78, zero skips. Real dispatch test requires both distinct poses and candidate-owned evidence, fresh Provider repair, rejection without promotion, and zero sheets after apex failure. Syntax/typecheck/build/docs/diff pass. Safe isolated Host50479→93443 retains244/1/177 ledger bytes, semantic settings and46 frames. Fresh `09026e83-00c3-4ba9-8104-f9882b1eb6de` (`image-jump-apex-job.json`, watcher78269) is active. Follow to terminal; do not change installed sources.

### Task 14: Condition the jump apex on its lowered-appendage crouch

**Evidence:** Jump14 terminal `09026e83` rejects sheet68, one processing failure, repair53. Actual apex source returns a full raised greeting palm copied from the dominant canonical, although its crouch source has lowered forelimbs. The canonical-primary collage supplies two contradictory starting silhouettes; the textual pose-authority split does not ensure compliance. All new images/archives and terminal249/1/179 remain retained.

**Minimal change:** Apex generation receives its technically approved crouch as the one full-resolution editing reference, preserving that pose's existing lowered forelimbs while folding support limbs. Canonical remains the independent technical quality reference; downstream sheet still uses full canonical plus crouch/apex examples and original gates. Bind the actual consumed crouch hash as peak-conditioning-source with every candidate. No unused conditioning collage. Jump image15 only; work24/video/accepted bindings unchanged. No paid rescore or source promotion.

- [x] Red resolver/real-dispatch regression: actual single edit reference is crouch, QA reference is canonical, exact input hash is retained, no greeting/competing-collage direction.
- [x] Implement source-only apex reference and dedicated prompt; retain input evidence.
- [x] Focused Host/board/prompt/runner tests and syntax/build/docs; install after terminal249/1/179/no reservations/46-frame checks.
- [x] Fresh jump pool to terminal and inspect exact new sources, original gates and accounting.

Task13 terminal: `09026e83` yields sheet68, processing failure and fresh Provider repair53, all rejected. Actual peak copies the canonical greeting palm while crouch forelimbs stay lowered; this invalid source does not become acceptable merely because technical QA passed. Ledger249/1/179, failures31, no reservations,46 frames intact (`image-jump-apex-terminal.json`). Task14 changes the directly observed conditioning conflict without changing gates.

Task14 verification/install: actual input red→green115/115, zero skips; syntax/typecheck/build/docs/diff pass. Isolated Host93443→28549 preserves249/1/179 ledger bytes, semantic settings and46 accepted frames. Fresh `55b29ba0-e2d0-4ac7-8c73-df24d2f55e90` (`image-jump-crouch-reference-job.json`, watcher53064) active; follow terminal before installed-source changes.

Task14 terminal: `55b29ba0` rejects new sheets43/54 and repair62. Actual crouch-conditioned apex retains lowered forelimbs and folded rear supports instead of restoring a greeting palm, but original whole-row visual gates still reject readability/cross-frame/style. Source improvement is not reliable action acceptance. Ledger254/1/182, failures31, no reservations;46 frames/checkpoints preserved and isolated Host28549 ready/resident with matching source hashes. Both exact final jump pose PNGs independently archived in `work-anatomy-jump-apex-continuation-settled.json`. No active Job, watcher/admission or installed-source discrepancy; full9/final/portable export remains open.

### Task 15: Review jump source identity and style before propagation

**Evidence:** Jump15 repair's original evaluator rejects style61/crossFrame72/readability35. The exact crouch23dc2731 and apexf8fbfc6c already have thinner outlines and changed face proportions compared with canonicalf9cee80d. Technical keyframe QA accepts them and the runtime dispatches five Provider requests before its first visual verdict. Prepared work already has the required source review chain.

**Minimal change:** Generalize the existing hash-retaining work source review for image jumping, using bounded `jump-crouch`/`jump-apex` intents and the unchanged canonical thresholds. Require crouch visual approval before apex generation and apex approval before any sheet. Retain immutable source bytes and full board/verdict artifacts; refuse unchanged rejected boards without another evaluation. Preserve work behavior and every accepted/video binding; bump only image jumping15→16. This prevents propagation of rejected sources; it does not establish jump acceptance or solve all generation defects.

**Files:** `host-model-bridge.js` owns source review/order/evidence; `hatch-pet-sprite-evaluator.js` validates the two code-owned intents and describes authorized jump articulation; existing Host/evaluator tests verify boundaries, hashes and dispatch order; `pet-character-generation.md` records the contract.

- [x] Add deterministic failing source-review, evaluator-intent and actual Host dispatch regressions, including rejection at crouch/apex, memoized refusal, original thresholds and immutable evidence.
- [x] Reuse the existing source-review helper, wire both jump stages, preserve work and appendage/art gates, bump image jump16 only.
- [x] Run focused suites plus syntax/typecheck/build/docs/diff; install only after terminal/no-reservation and seven-checkpoint/46-frame preservation checks.
- [x] Follow one fresh jumping admission to terminal, inspect new sources and original verdicts, and record attempts separately from unverified monetary charges.

Task15 verification/install: four deterministic red failures→128/128 green, zero skips. Real Host regression proves crouch-before-apex and apex-before-sheet dispatch, immutable source/board/verdict/conditioning hashes in each candidate, source refusals stop downstream generation, memoized apex rejection, and accepted/video bindings unchanged. Syntax/typecheck/build/docs/diff pass. Isolated Host28549→94667 (launcher53239) preserves254/1/182 ledger bytes, semantic settings, seven checkpoints/46 frame hashes and matching installed/source hashes (`jump-source-review-resume-baseline.json`). Fresh preflight admitted `creator.workflow:9e6d0139-0bd2-4825-80fc-17e9edae0df6`, `image-jump-source-review-job.json`, watcher33901. Follow to terminal; no installed-source edits or concurrent admission.

Task15 terminal: fresh9e6d0139 rejects crouch before apex or sheets: identity96/style96/silhouette88/overall82, major action-unreadable. Sourceb2a3a4b4 is retained by hash with original verdict. One Provider/one evaluator call settles255/1/183, failures31, no reservations,46 frames preserved. Stored actionResult is historical jump15 output, not a new sheet result. Source review propagation is verified; jump acceptance remains open.

### Task 16: Express the jump crouch through observable support-joint flexion

**Evidence:** Sourceb2a3a4b4 is still an upright seated kitten with nearly straight forelegs. Actual CHANGE says only “grounded anticipation … ready to jump”, and ACTION PLAN repeats “crouch” without defining the support-joint change. Original visual verdict rejects action-unreadable/overall82 while identity/style96 pass.

**Minimal change:** For the named image-only grounded jump anticipation preparation, specify deep flexion of existing support joints, chest/pelvis approaching planted feet without shrinking head/torso; quadrupeds bend front elbows and rear hocks instead of an upright seated chest. Put the complete instruction in the existing240-character moment bound and match its Host primary motion. Keep generic/video start semantics byte-identical and all source/art gates unchanged. Jump image16→17 only.

- [x] Red final-prompt regression verifies the full crouch moment through normal/fallback/soft-retry compilation and unchanged generic/video semantics.
- [x] Implement named image-start articulation and version17; run focused tests, syntax/typecheck/build/docs/diff.
- [x] Preserve terminal255/1/183 state/settings/46 frames, install exact sources, and follow one fresh admission through the original source gates.

Task16 verification/install: missing joint-articulation/version red→143/143 green, zero skips. Final normal/fallback/soft-retry moments retain the219-character crouch instruction; generic jump start wording stays unchanged. Syntax/typecheck/build/docs/diff pass. Safe isolated Host94667→30556 ready/resident (launcher3804) preserves255/1/183 ledger bytes, semantic settings, seven checkpoints/46 frames and exact source hashes (`jump-joint-crouch-resume-baseline.json`). Fresh preflight admitted `creator.workflow:3f8bd1d5-5cef-4ff3-a5dc-532fef40f33e`, `image-jump-joint-crouch-job.json`, watcher90532. Follow exact Job to terminal before installed-source edits or another admission.

Task16 terminal:3f8bd1d5 rejects fresh crouch4bf5507e (identity93/silhouette76/style90/overall78, silhouette/action defects) before apex/sheets. Next two fresh requests9dffec76 and20e4659a fail downloading Provider image bytes, with no new visual verdict: process-local Cloudflare DoH fetch independently reproduces ECONNRESET; workstation DNS returns synthetic198.18 addresses. Tencent/Ali DoH independently return real public A records for all three existing image hosts. The isolated public-image-dns.cjs now has a bounded Tencent→Ali→Cloudflare fallback, retaining original SSRF validation, address pinning, redirects and TLS checks. Three-host resolver check passes; Host30556→39961 ready/resident (launcher44004),258/1/184 ledger bytes/settings/46 frames unchanged (`jump-dns-fallback-resume-baseline.json`). Fresh55edff0a successfully downloads/generates a new source5b6b4a7c, then canonical visual review rejects identity82/silhouette74/style86/overall79/action-unreadable. No apex/sheet is generated. DNS recovery is verified; art acceptance is still unresolved.

Settled evidence: `jump-source-joint-dns-continuation-settled.json`,259/1/185, failures33, no reservations or active Job; all seven checkpoints/46 frame hashes and installed/source hashes preserved. This continuation adds5 Provider attempts/3 evaluations and2 download failures from254/1/182; monetary charges remain unverified. Source PNGs/boards/verdicts retained by exact hashes. No production mutation, deletion, commit or push. Full9/final/portable export remains open. Next investigate canonical-to-crouch identity/outline preservation and actual joint articulation; do not rescore these rejected boards or describe historical jump15 actionResult as fresh jump17 evidence.

### Task 17: Preserve dark outlines during dark-background cutout

**Evidence:** Retained jump15 raw candidate3 is fully opaque with black[0,0,0] background. `isLikelyEdgeBackground` uses the same RGB Manhattan threshold86 for black as for light backgrounds; a connected dark brown outline[36,18,1] has distance55 and is erased along with black. The currently retained prepared source PNGs were overwritten in place during cutout, so no pre-cutout source survives; raw sheet provides a replayable original. This is a processing defect, independent of artistic pose acceptance.

**Minimal change:** For near-neutral dark backgrounds (luminance<64/saturation<38), use a conservative18 RGB-distance threshold while preserving current light/chromatic behavior and flood-fill connectivity. Add a fixture with known dark outline/cream interior and black backdrop; black must become transparent while every authored outline/interior pixel remains. Replay retained raw sheet without paid evaluation, inspect before/after at runtime scale, and quantify removed dark contour pixels. Keep all technical/visual gates. Bump only missing image work/jump bindings for future output; accepted rows/video remain preserved.

- [x] Red known-pixel regression for black backdrop with dark brown connected outline and light interior; existing light/transparent behavior unchanged.
- [x] Apply bounded dark-background threshold, run cutout/processor/Host/runner and syntax/typecheck/build/docs checks.
- [x] Replay retained raw jump sheet to separate processing evidence from art acceptance; preserve original file hash and retained rejected verdict.
- [x] Install after terminal/no-reservation/seven-checkpoint/46-frame checks; follow a fresh missing-action pool to terminal under original gates.

Task17 verification/install: known dark-brown[36,18,1] contour red(actual transparent)→green exact pixels, including near-black[2,2,2] matte and unchanged transparent input. Cutout/processor/Host/runner/anchor/frame-builder/row-extractor/atlas180/180 pass, zero skips. Actual retained raw jump5f0e6f91 replay preserves10695 additional pixels,10669 dark, zero newly removed/changed retained RGB; original raw SHA unchanged, no paid rescore (`dark-outline-replay.json`, `dark-outline-comparison.png`). Syntax/typecheck/build/docs/diff pass. Missing image work25/jump18 only; video/accepted bindings retained. Safe Host39961→91488 ready/resident (launcher51380),259/1/185 ledger bytes/settings/seven checkpoints/46 frames/source hashes unchanged (`dark-outline-resume-baseline.json`). Fresh preflight admitted `creator.workflow:8a13e1ff-752c-480d-8838-2de6e129464d`, `image-jump-dark-outline-job.json`, watcher17347. Follow exact Job to terminal before installed-source edits/another admission. Processing evidence does not establish jump art acceptance.

Task17 jump terminal:8a13e1ff first crouch92e0fc7a passes original canonical gate95 (identity96/silhouette94/style96), but apex5a30fef9 rejects silhouette82/overall86. No sheets produced; retained actionResult belongs to jump15. Settled261/1/187, failures33, no reservations,46 accepted frames intact (`image-jump-dark-outline-terminal.json`). This source success does not establish action acceptance. Fresh preflight then admits work25 `1080e33f-43c3-49d6-9bac-629b58dd98d7` (`image-work-dark-outline-job.json`, watcher95378), testing the same matte fix on the other missing action. Follow terminal with no concurrent admission/installed-source edit.

Task17 work terminal:1080e33f source01a338a9 rejects action-unreadable/overall78 (identity92/style93), before lift/sheets. Second fresh jump9b1aad20 crouchac7aba43 rejects identity88/overall88 with action/cross-action defects, before apex. Settled263/1/189, failures33, no reservations,46 accepted frames intact. Each source/verdict is retained; no old board rescored.

### Task 18: Permit the downward head articulation required by image work

**Evidence:** Exact contact01a338a9 looks toward the viewer with a tilted tablet. Original visual gate rejects action-unreadable. Image start requests downward gaze but locks the entire canonical head; image sheets also inherit a whole-head lock. The canonical head faces the viewer. Preserving its angle competes with looking at the screen. Source reviewer already authorizes downward gaze/articulation.

**Minimal change:** Image work only, permit a small downward neck rotation while locking face design/skull width/eye shape. Request pupils toward the screen and prohibit viewer gaze in the final bounded start moment. Peak/sheets preserve the prepared downward head angle rather than the canonical angle. Keep video/review semantics byte-identical and all gates. Work image25→26 only; jump18 remains.

- [x] Add failing actual start/sheet prompt assertions and final240-character moment/fallback/soft-retry tests, plus unchanged video/review baseline.
- [x] Implement scoped image preparation flag and head-design/angle locks; run Host/prompt/anchor/evaluator/runner tests and syntax/typecheck/build/docs/diff.
- [x] Install after terminal/no-reservation/seven-checkpoint/46-frame checks; run one fresh work pool to terminal and inspect original source verdict.

Task18 verification/install: three head-angle/version red regressions→138/138 green, zero skips; syntax/typecheck/build/docs/diff pass. Start final bounded moments retain downward tilt/pupils/screen/not-viewer/feet/lap-board through model fallback/soft retry, and video start keeps prior head lock. Safe isolated Host91488→30209 ready/resident (launcher17583),263/1/189 ledger bytes/settings/seven checkpoints/46 frames/exact installed hashes unchanged (`work-head-angle-resume-baseline.json`). Fresh5c8e31d5 contact2f0e786b now visibly tilts/looks down, but source gate rejects action-unreadable/overall86 (identity93/silhouette90/style95). Actual image also has a suspicious extra forepaw on the tablet left edge; do not reuse/promote this source. Settled264/1/190, failures33,46 frames intact (`image-work-head-angle-terminal.json`). Fresh preflight admits second pool456d4250-3699-4deb-b9ec-5412db0a91c3 (`image-work-head-angle-pool2-job.json`, watcher43071). Follow exact Job to terminal; no concurrent admission/installed-source edits.

Task18 second pool terminal:456d4250 contactb482c7ec preserves downward head/gaze and no obvious third side-grip forepaw, but original source gate rejects action-unreadable/cross-action inconsistency/overall80 (identity94/silhouette88/style94). No lift/sheets. `image-work-head-angle-pool2-terminal.json` preserves full evidence; do not promote source or reuse historic actionResult as fresh output.

Settled continuation: `dark-outline-work-head-continuation-settled.json` records265/1/191, failures33, no reservations/active Job, ready/resident Host30209 (launcher17583), exact installed/source hashes and all seven checkpoints/46 frames preserved. Adds6 Provider/6 evaluator calls from259/1/185, zero new transport failures; monetary charges unverified. Dark contour regression180/180, image service80/80, head-angle138/138, zero skips; syntax/typecheck/build/docs/diff pass. Original source/raw/board/verdict hashes retained; original gates unchanged. Work26/jump18/final/export remain open. No production mutation, deletion, commit/push or budget-cap change.

Next evidence: first dark-outline crouch92e0fc7a passed95 and is immutable; rejected apex5a30fef9 has silhouette82/overall86. Investigate actual crouch→apex anatomy/face-scale change without rescoring either board or adding an exception. Work2f0e786b has suspicious extra forepaw despite rejected verdict; do not treat it as reliable anatomy. Latestb482c7ec source is rejected and must remain so. Source stages overwrite shared Provider paths; immutable reviewed copies are authoritative. No fresh jump18/work26 sheets exist yet.

### Task 19: Scope the prepared image apex to support-joint edits

**Evidence:** Exact passing crouch92e0fc7a scores95; its direct apex5a30fef9 rejects silhouette82/overall86. The apex request CHANGE uses generic “full body clearly above the starting baseline”, while COMPOSITION forces lower-center/78% occupancy. This asks for whole-body re-layout while the desired source delta is folded support joints; the final five-frame sheet already owns the vertical trajectory. Head/face proportions and torso projection visibly drift in the returned apex.

**Minimal change:** For the named `articulated airborne jump apex` image preparation only, CHANGE requests local existing-joint articulation with fixed head/torso/tail pixels, position and scale. A dedicated reference-gated composition retains the crouch canvas framing and edits only limb pixels; removes the independent78%-occupancy re-layout. Retain lowered forelimbs with flexed elbows and folded existing support feet, never add limbs. Generic/video peak, downstream trajectory, canonical source gate and thresholds remain unchanged. Image jump18→19 only; work26/accepted bindings unchanged.

- [x] Add red named-apex final prompt tests covering narrow CHANGE and composition, fallback/soft retry, unchanged generic/video peak and shared source hashes.
- [x] Implement bounded named-apex moment and crouch-conditioned composition; run Host/prompt/anchor/board/evaluator/runner suites and syntax/typecheck/build/docs/diff.
- [x] Install after terminal/no-reservation/seven-checkpoint/46-frame checks; fresh jump to terminal and record source/row acceptance separately.

Task19 verification/install: generic whole-body lift and binding red→144/144 green, zero skips. Named-apex CHANGE/COMPOSITION retains the215-character local edit through fallback/soft retry; generic/video peak unchanged. Syntax/typecheck/build/docs/diff pass. Safe Host30209→70555 ready/resident (launcher73247),265/1/191 ledger bytes/settings/seven checkpoints/46 frames/exact hashes unchanged (`jump-local-apex-resume-baseline.json`). Fresh preflight admitted `creator.workflow:7adfed22-23df-4eb3-87a1-4788a456c43a`, `image-jump-local-apex-job.json`, watcher40832. Follow terminal before another admission/installed-source edit.

Task19 first two admissions7adfed22/fcf013a9 fail with503 at start (no new source or evaluation). Third87dfa62d returns a fresh crouch02eca432 but original gate rejects silhouette84/overall82/action/cross-action, before apex. Settled268/1/192, failures35, no reservations,46 frames intact; no jump19 apex/sheet has been generated yet.

### Task 20: Resume an independently verified approved jump crouch

**Evidence:** Retry unconditionally regenerates the start even though crouch92e0fc7a already passed95 and its immutable source/board/original evaluation evidence survive. Three retries spend calls before exercising the apex fix. Action checkpoint reuse exists, but approved source-stage recovery does not.

**Minimal change:** Jump image start only may restore a previous canonical-approved crouch for the same run/canonical. Verify exact retained source hash, original evaluator evidence and board hash; rebuild the board from current canonical/source, compare hash, recheck original scores/confidence/defects against current canonical thresholds and rerun current technical keyframe QA. Reject missing/corrupt/changed evidence and fall back to normal fresh generation. Never reuse rejected/cannot-evaluate sources, never paid-rescore. Return full source/board/verdict/evaluation evidence artifacts with a reuse marker. No action acceptance implied. Work/video/accepted rows unchanged; jump image19→20.

- [x] Red restore regression for approved95-style evidence, zero generation/evaluation on reuse, score/major defect/evidence/source/canonical mismatch refusal and technical failure fallback.
- [x] Implement same-run verified crouch recovery and memoization before start Provider call; run Host/prompt/evaluator/runner/board regressions and syntax/typecheck/build/docs.
- [x] After terminal268/1/192 preservation/install, fresh jump must dispatch apex first from retained approved bytes; follow terminal and original gates.

Task20 verification: missing helper/version red→182/182 green, zero skips. Covers immutable source/board/evidence/canonical mismatch, matching records below current identity threshold, missing evidence, technical opacity rejection and single memoized fresh-generation fallback. Actual retained92e0fc7a restores offline with all four artifacts verified and identical reconstructed board, zero paid calls (`jump-approved-crouch-offline-restore.json`). Syntax/typecheck/build/docs/diff pass. Installation/admission follows only after settled268/1/192 and preservation verification.

Task20 installation/first trial: Host70555→14882 ready/resident (launcher22214), exact source/268/1/192 ledger bytes/settings/seven checkpoints/46 frames preserved. Fresh487fd6d9 skips crouch generation/review and dispatches named local-edit apex first from immutable92e0fc7a. New apexe7d698fb rejects identity84/silhouette70/overall78 with major action/silhouette defects; no sheet. `image-jump-approved-crouch-terminal.json` records269/1/193, failures35, no reservations and46 frames intact. Recovery behavior is verified, artistic improvement is not. Fresh second apexa06cdb20 active (`image-jump-approved-crouch-pool2-job.json`, watcher61382).

Task20 subsequent trials/settled: second a06cdb20 apex503, no new image or evaluator. Third253b4516 apex4bf10a21 passes canonical96 (identity97/silhouette95/style98), then three fresh sheets remain rejected. Candidate1 technical pass/identity93/readability82/crossFrame87/crossAction91/style93/overall88, with major unreadable landing frame4. Candidate2 paste-clamped/grounding correction/body-scale warnings and no visual score. Repair readability42/crossFrame48/overall58. Final unchanged board9283f4a4 retains rejection74 with no paid rescore. Source96 is not jump/action/full/final/export acceptance. `image-jump-approved-crouch-pool3-terminal.json` and `jump-local-apex-approved-crouch-continuation-settled.json` record274/1/196, failures36, no active Job/reservation,46 frames and exact installed/source hashes intact. Production read-only health ready/resident/watchdog active; no mutations. Full acceptance7/9 remains. Next inspect actual candidate1 landing geometry; retain approved crouch/apex and rejected boards rather than rescore or manually promote.

### Task 21: Make landing contact distinct from airborne downward reach

**Evidence:** Archived jump20 candidate1 raw93bd3a2a already draws frame4 with hanging forepaws and uneven extended support tips. Technical QA passes because it can align only the bottom-most pixel to a baseline. Original visual review rejects frame4/actionReadability82 despite overall88. Both takeoff and landing currently say “front appendages reach downward”, so the landing beat lacks an explicit visible contact state; adding translation cannot repair this source articulation.

**Minimal change:** Shared jump frame4 intent must specify touchdown rather than an approach to the ground: existing supporting tips firmly planted flat at the original baseline, bend support joints and lower torso onto planted supports to absorb impact, no hanging or hovering support tips. Preserve head/torso anatomical dimensions and no invented anatomy. This clarification reaches image generation and individual/final review together; all visual thresholds remain. Jump image20→21 and video review13→14 only; work and accepted actions unchanged. No modification or rescore of existing rejected boards.

- [x] Red final compiled frame4 contact/no-hover assertions through model fallback/repair plus exact evaluator-intent parity and jump-only binding changes.
- [x] Implement contact-first landing intent; run Host/prompt/runner/evaluator/processor regression and syntax/typecheck/build/docs/diff checks.
- [x] After terminal/no-reservation/46-frame snapshot, install verified Host and follow a fresh jump Job to terminal; distinguish source pose, action and final acceptance.

Task21 verification/trials: landing contact/version red→188/188 green, zero skips. Initial long landing text exposed240-character truncation;233-character phase keeps full contact/no-hover and anatomical dimensions identical in generated/evaluator intents through fallback/repair. Syntax/typecheck/build/docs/diff pass. Safe isolated Host14882→76610 ready/resident (launcher95669),274/1/196 ledger bytes/settings/46 frames/source hash retained (`jump-landing-contact-resume-baseline.json`). Fresh1bef06b9 and53e13253 both reject new apex before sheets: e82a30dc identity83/silhouette80/overall83, e1df5768 identity84/silhouette78/overall83. No jump21 landing art exercised. Terminal276/1/198, failures36, no reservations,46 frames intact.

### Task 22: Recover approved apex under the same evidence policy

**Evidence:** Two fresh jump21 apex failures block landing verification despite immutable apex4bf10a21 already passing96 under the original canonical gate. Start recovery already verifies original source/board/evidence/current thresholds/technical QA; peak unnecessarily bypasses this recovery.

**Minimal change:** Generalize retained jump-pose lookup with an explicit start/peak role. Image peak checks verified same-run/canonical jump-apex before generation, rejects equality with start and returns full original evidence. Restored apex retains current crouch conditioning-source evidence. Rejected poses remain rejected and all current checks stay identical. Work/video unaffected; image jump21→22 only (video review14 stays).

- [x] Red approved-apex recovery, stage mismatch refusal and zero-generation/review concurrent resolver test; approved-start policy still covered.
- [x] Reuse shared verification for explicit jump stage and memoized peak recovery; focused regressions/syntax/typecheck/build/docs/diff.
- [x] Snapshot settled276/1/198/46 frames, install, and fresh action pool must dispatch sheet first using verified95/96 source pair; follow original gates to terminal.

Task22 verification/install: approved-apex bypass/version red→189/189 green, zero skips; current actual apex4bf10a21 restores with all four hashed artifacts and identical rebuilt board, no paid calls. Syntax/typecheck/build/docs/diff pass. Safe Host76610→18959 ready/resident (launcher66383),276/1/198 ledger bytes/settings/46 frames/source hashes preserved (`jump-apex-recovery-resume-baseline.json`). Freshc61f9ac6 dispatches sheets first from verified95/96 pair with no source Provider/evaluator calls; first sheet503, next readability84/crossFrame84/overall85 rejects landing4, other sheets technical failures. Terminal280/1/199, failures37. Both source evidence quartets retained in candidate archive.

Task22 second poold198b08d succeeds jump action under original gates: candidate2 raw6253ffed, board98596d78, identity92/readability89/crossFrame87/crossAction90/smallScale91/style94/overall90, confidence.85, minor defects only. Checkpoint22 written with five frame hashes; `accepted-actions-after-jumping.json` verifies all eight checkpoints/51 frames. Final package new board6fe067b7 rejects overall83/distinctness78/crossAction83 (identity91/style90), major waving unreadability and right/left cross-frame defects. No final/export acceptance. Job itself terminal failed at final gate (`image-jump-recovered-pair-landing-pool2-terminal.json`), ledger282/1/202, failures37/no reservations. Work26 fresh e5a50cde active (`image-work-after-jump-acceptance-job.json`, watcher58358). Follow exact Job; no installed edits while active. Acceptance now8/9, work/final/independent portable export remain open.

Work26 e5a50cde terminal after jump acceptance: source contact45b6a62c passes91 and lift20588394 passes89 under unchanged canonical gates; image candidates3ae50c23/6ab997dc reject65/72, registered dual-source repair3c63eb75 rejects83 (readability82/smallScale78, major package-action-conflict). Actual task gesture remains unclear/distinct from review at runtime; no work acceptance. `image-work-after-jump-acceptance-terminal.json` verifies51 frames. Settled `jump-accepted-work-source-continuation-settled.json`:286/1/207, failures37/no active Job/reservations, Host18959 ready/resident, exact installed/source hashes and eight checkpoints/51 frames preserved. Adds12 Provider/11 evaluator attempts and one503 from274/1/196; monetary charges unverified. No production mutation/deletion/commit/push/cap changes. Next inspect new source pair and runtime work interaction against immutable rejected verdict before another change. Full8/9/final/export still open.

### Task 23: Align work endpoint intent with the prepared contact pose

**Evidence:** The prepared source and registered two-pose sequence use contact/lift/contact/lift/contact/contact. Shared generation/evaluation phases instead demand a tip just above the screen in frames1/6. Immutable repair evaluation1a6ec625 reports frame1 major package-action-conflict and frame1/6 unreadability despite identity92/style94/crossFrame92. This is a reproducible contract mismatch, not evidence that the art passes.

**Minimal change:** Specify screen-interior contact below the rim in first/last work phases, preserving both lifts and taps. Shared image/video evaluation semantics require image work26→27 and video work24→25; other action bindings, immutable rigs, source-review gates and all quality thresholds stay unchanged. Fresh art only; no paid rescore of the unchanged rejected board.

- [x] Red endpoint contact/no-hover assertions through compiled prompts/fallback/repair, exact individual/final evaluator parity and scoped bindings.
- [x] Implement shared endpoint phases; run focused Host/rig/prompt/evaluator/runner/processor tests and syntax/typecheck/build/docs/diff checks.
- [x] Verify terminal/no reservations/eight checkpoints/51 frames, back up and safely install; follow a fresh work trial to original-gate terminal and record actual call counters.

Task23 implementation/install: three red endpoint/binding regressions→221/221 green, zero skips. Syntax/typecheck/build/docs/diff pass. Image work27/video work25 only; review19, jump22/14 and accepted rows unchanged. Safe Host18959→775 ready/resident (launcher14695),286/1/207 ledger bytes/semantic settings/eight checkpoints/51 frames and exact installed/source hash preserved (`work-contact-endpoints-resume-baseline.json`). Fresh preflight admits ecdc4791 (`image-work-contact-endpoints-job.json`, watcher32405); follow exact Job to terminal before another admission/installed edit. Root semantic mismatch is fixed in tests; new art/action/final/export acceptance remains unproven.

Task23 trial terminal: fresh contact8da09c04 rejects identity88/overall84 with major unreadability/identity drift before lift or sheets. Original gates preserved; historical work26 actionResult is not work27 evidence. Ledger287/1/208, failures37/no reservations,51 frames verified (`image-work-contact-endpoints-terminal.json`). Changed endpoint semantics have not yet reached new art.

### Task 24: Recover the last fully reviewed work source pair

**Evidence:** Fresh source8da09c04 prevents verification of the endpoint fix despite retained contact45b6a62c/lift20588394 original approvals91/89. Jump already resumes reviewed poses without another paid source generation. Work always regenerates and discards a completed source stage.

**Minimal change:** Reuse the existing immutable pose verification for work only when the latest complete work-motion reference board binds the canonical/contact/lift hashes. Verify both original canonical reviews, current score/defect/confidence thresholds, transparency and technical QA, rebuild the identical reference board, and require distinct pair hashes. Never search arbitrary older work approvals (the earlier suspicious39d194 source is not the bound pair). Missing/tampered/mismatched evidence falls back to fresh generation. Image work27→28 only; video/other actions and original action/package gates unchanged.

- [x] Red complete-pair resolver/memoized zero-dispatch and tampered/rejected/stage/canonical/path/technical refusal regressions.
- [x] Extend verified pose helper and bind image work recovery to the last complete pair; focused tests and syntax/typecheck/build/docs/diff.
- [x] Offline verify actual91/89 pair with zero paid calls; safe install preserving287/1/208/eight checkpoints/51 frames, then fresh sheets under original gates.

Task24 implementation/install: complete-pair bypass/version red→222/222 green, zero skips; existing jump corruption/current-threshold/technical refusal regressions remain green. Syntax/typecheck/build/docs/diff pass. Actual contact45b6a62c/lift20588394 restores with eight hashed original artifacts and unchanged ledger (`work-pair-offline-recovery.json`), only through complete matching motion-board metadata/pixels. Original source board is not overwritten. Safe Host775→28278 ready/resident (launcher10321),287/1/208 ledger bytes/settings/eight checkpoints/51 frames/source hash preserved (`work-pair-recovery-resume-baseline.json`). Fresh49f641dc admitted (`image-work-recovered-pair-contact-endpoints-job.json`, watcher35106); follow terminal before another admission or installed edit. Image work28/video25, review/jump/other accepted bindings unchanged. No source/art approval inferred for whole action/final/export.

Task24 terminal: recovered original sources dispatch two fresh sheets without any source Provider/evaluator calls. Candidateabaa7f83 rejects82 (identity90/readability78/crossFrame95/style83);11880aff rejects78. The identical deterministic repair board retains its original83 rejection without paid rescore. Ledger289/1/210, failures37/no reservations,51 frames intact (`image-work-recovered-pair-contact-endpoints-terminal.json`). Inspecting new boardb9000241 shows pressed paws at the far/top rim in all contact frames1/3/5/6, matching exact major unreadability defects; the requested screen-interior contact is still visually absent.

### Task 25: Put the work contact visibly inside the screen

**Evidence:** New work28 boardsb9000241/bf187b97 both fail contact frames1/3/5/6; paws stop at the far rim while dark control bars remain unobstructed. “Below the top rim” alone has not produced interior contact.

**Minimal change:** The named image source and shared work contact phases explicitly cross the far rim and press the lower dark screen bar. Preserve gaze, anatomy, rigid held tablet and lift/contact cycle. Original canonical reviewer must check that same contact geometry. Add a work source-contract version to immutable verdicts; pair recovery refuses obsolete/missing contract versions, so old rim-contact sources cannot silently bypass the changed intent. Image work28→29 and shared video review25→26; all thresholds and unrelated action bindings remain unchanged.

- [x] Red bounded compiled source/sheet contact assertions, source-review geometry and obsolete-source refusal.
- [x] Minimal contact geometry/version fix; focused tests and syntax/typecheck/build/docs/diff.
- [x] Safe install at289/1/210 with51 frames preserved; fresh source/action trial under original gates.

Task25 implementation/install: six red geometry/version regressions→222/222 green, zero skips; full compiled contact beats184/179/180/191 characters fit240 and match evaluator plans. Named image contact crosses far rim and presses lower dark screen bar; screen overlap/partial bar occlusion required in generation and canonical reviewer. Source contract2 stored in verdict; old91/89 pair refuses offline with unchanged ledger (`work-interior-contact-obsolete-pair-refused.json`). Syntax/typecheck/build/docs/diff pass. Safe Host28278→6524 ready/resident (launcher70677),289/1/210 ledger bytes/settings/eight checkpoints/51 frames and exact installed three-file/evaluator hashes preserved (`work-interior-contact-resume-baseline.json`). Fresh e4705d2c (`image-work-interior-contact-job.json`, watcher3118) active; follow exact terminal before other admission/installed edits. Image work29/video26, other bindings/gates unchanged. Full8/9/final/independent portable export remain unproven.

Task25 terminals: e4705d2c source3d1a85b1 now presses the lower dark screen bar, but source review rejects overall84/major unreadability despite identity94/silhouette91/style94. Actual image shows an extra forepaw at the gripping side (one on far rim plus a separate side grip); do not recover/promote this rejected pose. Pool2 28fea3be fails HTTP429 before new image/evaluator. Ledger291/1/211, failures38/no reservations,51 frames preserved (`image-work-interior-contact-terminal.json`, `image-work-interior-contact-pool2-terminal.json`). Original work28 actionResult is historical, not a work29 score.

### Task 26: Assign one tip to each work forelimb

**Evidence:** Work29 source3d1a85b1 meets screen-interior geometry but visibly retains a rim-resting forepaw above the side-gripping paw, producing three forepaws. Existing generic “no additional” wording does not define each appendage's unique terminal location.

**Minimal change:** Only the named image work-contact source specifies two original forelimb endpoints: lead on lower screen control, opposite at outer side only, no additional far-rim tip. Trace both from their existing shoulders and preserve grounded supports. Keep source contract2/current reviewer anatomy requirements; no accepted contract2 pair exists. Image work29→30 only; video26, sheets and other bindings stay. Preserve all rejected evidence; no unchanged-board rescore.

- [x] Red bounded named source and final compiled shoulder/endpoint-map assertions, scoped image binding.
- [x] Minimal contact source endpoint map; focused regressions and syntax/typecheck/build/docs/diff.
- [ ] Safe install at291/1/211/51 frames, follow new independent source/action trial to terminal.

Task26 implementation/install: source endpoint/version red→222/222 green, zero skips; syntax/typecheck/build/docs/diff pass. The named source preserves screen contact/gaze/feet in the240-character bounded moment and explicit one-tip-per-original-shoulder clause through fallback/soft retry. Image work30 only; video26/accepted rows unchanged. Safe Host6524→48442 ready/resident (launcher10143),291/1/211 ledger bytes/settings/eight checkpoints/51 frames/source hashes preserved (`work-source-endpoints-resume-baseline.json`). New94af2639 (`image-work-source-endpoints-job.json`, watcher74377) active; follow exact terminal before another admission/installed edits. No full action/final/export acceptance inferred.


### Task27: Resume the bound approved work contact after lift rejection

Evidence: work30 Job71dc09ab terminal; exact contact10fa1c51 passes original canonical92/source-contract2, lift6f4e097d rejects identity/action83. Latest peak-conditioning-board binds canonical and that exact contact, but complete-pair-only recovery discards it. No sheets or work checkpoint generated;294/1/214,38 failures/no reservations, eight checkpoints/51 frames retained.

Files: host-model-bridge.js; host-model-bridge-quality-first.test.js. Reuse existing source verifier; require the retained peak-conditioning board/metadata, exact canonical/contact hashes, identical rebuilt board and current version2 verdict/original evaluation/QA. Pair remains first preference. Refuse incomplete/corrupt/obsolete evidence and preserve video behavior. No arbitrary source search or approval changes.

- [x] Reproduce contact-only retry with a complete bound conditioning board and no approved lift; assert zero source Provider/evaluator calls, four original hashed artifacts, concurrent memoization, corrupted/obsolete refusal.
- [x] Restore only that verified bound contact before fresh image generation; focused recovery regressions green.

### Task28: Edit the approved work contact directly for the lift

Evidence: rejected lift6f4e097d restored viewer-facing head/paw whereas approved contact has downward gaze and two original forepaws. Current dispatch uses a canonical-primary1536px collage with contact downsampled512px. Follow the proven jump source-edit chain: full approved contact as sole edit input, canonical as independent quality reference; conditioning collage remains hashed provenance/contact recovery binding. Local-edit composition retains contact framing/face/tablet/support, changes only lead joint. Original source/action/final thresholds remain.

Files: host-model-bridge.js, provider-image-prompt-clauses.js; quality-first/anchor/prompt tests. Image work31 only; video26 and other accepted bindings unchanged.

- [x] Reproduce full-resolution direct reference/prompt/compiler parity regression before implementation.
- [x] Direct contact conditioning with preserved local framing; fresh focused/syntax/docs verification.
- [ ] Safe isolated install only after terminal/no reservations/eight checkpoint51 hashes; fresh real retry and unchanged gates to terminal. Record attempts, actual visual result and open final/export scope.

Task27–28 source verification:223/223 focused tests pass, zero skips; actual contact10fa1c51 restores offline with four original hashed artifacts and zero paid calls (`work-contact-stage-offline-recovery.json`). Direct lift edit retains conditioning board plus actual full-resolution source in both Provider and rig evidence; identical contact output is refused. Image31/video26, original thresholds preserved.


### Task29: Keep the lifted tip above its exact screen-control target

Evidence: pixel-authority lift5cf82434 passes identity94/style94/silhouette88, rejects82 only for major action-unreadable. Actual image moves the fist above the tablet toward the chest instead of holding it one paw-height over the same lower control, making it resemble a raised greeting pose.

Files: action-semantics.js, provider-image-prompt-clauses.js and narrow prompt regression. Keep downward gaze, lead-side mapping, original contact coordinates, canonical source gate and action/final thresholds. State the vertical screen-space relationship explicitly: wrist remains over the same lower bar, only the tip lifts; elbow does not bring the paw to the chest/face. Image work32 only.

- [x] Red/green source prompt tests verify exact target alignment and forbidden chest/greeting lift.
- [ ] Only after terminal, install safely, fresh preflight, real trial; preserve every rejection and all51 old accepted frame hashes.

Task29 source regressions for same-control vertical lift pass, including bounded 240-character moment and model fallback; work32 only. Previous real source candidates: identity79/overall81 on first direct edit; second direct edit identity94/style94 but action-unreadable82; improved local prompt raises both hand and original screen target. No threshold changed.


### Task30: Cap screen-tip vertical travel

Evidence: latest work33 pose3733cdce: identity94/style96/silhouette91, action-unreadable major; visually its lead fist rises to mid-belly/chest rather than hovering just over the lower control. Wrist/tip vertical constraints are still interpreted too broadly.

Files: action-semantics.js, provider-image-prompt-clauses.js, regression. Keep wrist and elbow almost fixed; move only the tip just above (not paw-height above) the lower bar, with a visible narrow gap around half a paw-width. No raised forearm, bent wrist at chest height, or greeting silhouette. Preserve original independent source thresholds. Image work33 only.

- [ ] Regress bounded tip travel, screen anchor, elbow/wrist stability and identical model-fallback clause.
- [ ] Install only after final current terminal and unchanged eight/51 frame proof; fresh trial.


### Task31: Anchor the lifted fingertip inside the lower screen control

Evidence: latest short-lift source da4d99fd identity93/style94/overall71; blocking unreadable + major cross-action-inconsistent. Image puts a tiny red tip at the tablet upper border, not visibly over the lower control; the short-motion wording is visually ambiguous.

Files: action-semantics.js, provider-image-prompt-clauses.js, narrow regression. Explicit image-space geometry: tip ends centered over the lower dark bar, inside cream screen, at least one tip-width from all tablet borders; narrow air gap visible between tip and bar. Keep contact's handedness and tablet. Do not interpret “above bar” as touching the top rim. Image work34 only.

- [x] Assert inside-screen target and min border clearance in generated and fallback prompts; preserve240-char bound.
- [ ] Fresh isolate trial; canonical + final thresholds unchanged.

Task31 regressions: all223/223 focused tests pass after updating real compiled-sheet fixture assertions. Syntax/typecheck/build and docs drift pass; final archive/sheet artifact contract includes exact source/board.


### Task32: Preserve the original dorsal paw orientation in the hover

Evidence: lower-control lift dcdc5600 lands over the lower screen inside the border, but displays four pads toward viewer. Canonical gate rejects identity82/overall78 and major action-unreadable. Original approved contact shows dorsal paw side to viewer; existing work-appendage clause alone did not prevent paw inversion at the lift endpoint.

Files: action-semantics.js and provider-image-prompt-clauses.js, tests. Preserve dorsal side from contact toward viewer, pads parallel/down toward screen and occluded; only tiny digit tips lift from the bar. Keep forearm down at original tablet edge, not a raised fist. No extra hand or fingers beyond existing silhouette. Image work35 only, same original visual gates.

- [x] Regress dorsal orientation, elbow/wrist alignment and tiny tip separation in fallback/compiler.
- [ ] Install only when current task terminal, all previous 8 checkpoints/51 files verify.

Task32 regressions pass 223/223, zero skips; fresh typecheck/build pass. Dorsal-facing preservation and tiny tip hover are asserted in canonical model, fallback model, and real compiled sheet fixture.


### Task33: Preserve exact paw silhouette and conceal pad pattern

Evidence and terminal: Work36 Job d4557044 incurred one HTTP504; its retained dcdc5600 source remains rejected82/78 with major action-unreadable. Work37 Job `creator.workflow:0bcbbe00-8d59-4c4c-bc73-46dd1746651d` then failed canonical visual approval. Its three technically eligible `running` candidates scored82/78/83; the best remains unreadable and no checkpoint was accepted. `image-work-exact-paw-terminal.json` records Provider302/Planner1/Evaluator221, providerFailures39, no reservations, and all8 accepted checkpoints/51 frame hashes verified. Relative to the pre-restart snapshot, this continuation added1 Provider and1 Evaluator call. These are operation counts, not verified monetary charges. Do not rescore rejected art, increase caps, or weaken gates.

Minimal change: constrain image work37 to the exact existing white paw contour and pixel texture, with no toe beads or pad dots; move only the leading tip edge four pixels vertically, keeping all else fixed. Keep the upright grip/orientation in the approved contact and visual thresholds unchanged.

- [x] Red/green bounded-source prompt and model fallback tests.
- [x] Install after hash/baseline checks, run one isolated trial and canonical evaluations, preserve the rejection, and record terminal state.
- [ ] Achieve an independently accepted `running` source and complete the final package gate/export; no promotion absent original-gate pass.
