# Pet Character And Action Generation

> Last updated: 2026-12-10
> Source baseline: `e14defcb` (`main`, 2026-12-12)
> Status: current implementation contract; target-platform and human art acceptance remain separate from code-level verification

The 2026-11-20 [package repair layering plan](superpowers/plans/2026-11-20-package-repair-layering.md) records the shared bounded final-package repair boundary and its lease, checkpoint and directional mirror guarantees.

This document is the current implementation contract for generating an OpenPet character and its official actions from one user reference image. It replaces the former keyframe-parent full-pet workflow documentation.

The [Muse video API and prompt contract](muse-video-api-contract.md) records the current first-frame request, versioned six-second motion timing, local paid-task evidence and proposed server guarantees. Its [reliability implementation plan](superpowers/plans/2026-11-15-video-pipeline-reliability.md) separates local regression verification from fresh Provider art acceptance.

The [2026-11-15 integrity and recovery review](pet-generation-review.md) records the final-package checkpoint boundary, immediate candidate persistence, cancellation propagation, partial video-batch recovery and their verification limits.

The [video frame and desktop motion implementation](superpowers/plans/2026-11-19-video-frames-and-desktop-motion.md) adds native playback for retained video actions. Import and export automatically use multi-row atlases with up to 120 chronological frames and the source duration when every published action has retained video evidence. Directional running moves the pet window; jumping moves it along the source root trajectory and restores the landing position on interruption. Walking uses directional animation frames with one movement driver. The `running` work-state action remains stationary. Original compact Codex export remains available through `playbackFormat: "codex-atlas-v1"`.

Native jumping frames use a fixed subject height measured from the normalized idle clip. Each frame is resized proportionally to remove source camera zoom; wide airborne poses expand the transparent canvas. The renderer fits jump assets by height so the added horizontal space cannot shrink the body. Clips with at least five frames blend their first/last 180ms (at most one quarter of the clip per boundary) to the idle clip's first frame, with alpha-correct compositing and a smooth grounded motion envelope. This preserves frame count, clip duration and the middle performance while avoiding abrupt pose/detail changes on entry and return. Original root metrics still drive window movement, and retained video sources remain trusted without visual scoring. Playback cache version 4 invalidates exports made before these conversion rules.

For non-looping actions the sprite player owns the return to idle after the final frame's duration. Native motion completion lands the window without preempting the last sprite, so independent timer drift cannot skip the landing anchor.

Native playback delivery can resume after a conversion command exits. Build locks record their owning process; a confirmed dead owner can be reclaimed, while live or uncertain owners remain protected. Empty legacy locks are reclaimable only after 30 minutes. Duplicate callers within one process share the same build. A missing, damaged or unreadable derived cache is rebuilt from the already hash-verified retained sources; changed source bytes still stop export/import. A handled conversion failure removes only that attempt's newly allocated incomplete output and temporary index. Previous deliverables and paid source evidence remain available.

Clicking Import available actions in Create supplies the explicit human approval record required by the command contract. Approved and already imported runs can both import the same native package again and reuse its verified conversion. A published-package approval or import failure returns a retryable Create result instead of silently composing a compact, lower-frame-count replacement. The partial composer remains available when there is no current complete published package, subject to accepted idle and frame-integrity checks. Create keeps the import button available after a failed attempt, so recovery does not require generating another action or video.

Video matting uses the independent identity and action references to distinguish authored colors from chroma contamination. Legacy native candidates missing their own matte reference reuse the verified idle reference from the same run. Enclosed key-color holes are removed when absent from that reference; compressed dark-outline spill is decontaminated only when the reference contains no dominant key-channel color. A second reference-protected channel cleanup follows frame resampling, which can reintroduce green fringes by mixing neighboring colors. Authored green references and `source-alpha` mode bypass that final cleanup. Authored colors are protected before edge traversal as well as enclosed cleanup: every nonzero reference alpha counts, including faint details and teal inside the broad key tolerance. If the reference shares the key channel, removal is restricted to a narrow, distinct backdrop; an exact foreground/key conflict is retained conservatively. Native playback cache version 9 invalidates earlier matte and idle-transition conversions; source videos remain unchanged and no visual quality gate is added.

New video tasks capture the identity, independent matte reference and action-start bytes before dispatch, select a green, blue or red backdrop against their palettes, and retain their union as an exact, deduplicated color-reference PNG. Even alpha-1 details count; transparent RGB does not. This palette is for color protection only, not pose geometry. The selected color is shared by first-frame compositing, Muse/Grok prompts, provider contracts, local matting and hash-bound execution evidence. Each frame sequence resolves its protection policy once and shares it across matting and final resampling. Recovery, processor migration and native export use the retained action palette instead of rereading a changing original or substituting the identity alone. Native exports carry the retained color and reference hash into the cache fingerprint. Paid-task recovery preserves its original color and prompt, and legacy tasks without color metadata keep their original green backdrop and original reference binding. Color alone cannot separate foreground and background with identical RGB; these ambiguous old pixels are retained rather than erased. The [November 20 review](pet-generation-review.md#action-palette-lifecycle-review-2026-11-20) records the reproduced defects and verification.

## 1. Product outcome

The normal Create flow is progressive: first it produces and imports one usable default character (`canonical + idle`). Optional actions are generated, replaced, or iterated independently later and imported into that same pack. It produces:

- one source-faithful canonical character selected automatically from recommended candidates or explicitly by its owner from any hash-verified technically usable candidate;
- a required `idle` action; optional action catalog entries remain available without being scheduled during initial creation;
- retained raw, processed, prompt, image-evaluator (when used), contact-sheet, GIF, checkpoint, and package evidence;
- a partial or complete official atlas that never substitutes copied idle art for a failed action;
- explicit review, import, and activation boundaries.

Image-generated characters and action sheets retain their configured visual recommendations and explicit owner review. Video-model actions use the first returned result directly after the format conversion needed by the runtime. Artistic scores, pixel/identity similarity checks, readability vetoes, action-level visual scoring and artistic repair loops do not decide whether a video is accepted. Video processing can still stop when the Provider response, downloaded media, or runtime conversion is technically unusable.

Candidate decisions have two independent dimensions:

- `technicalEligible`: the retained asset is present, path-safe, hash-current, processable, and complete enough to materialize;
- `recommended`: image candidates pass the current deterministic and model-assisted quality profile; video direct-use candidates set this selection flag by policy without visual evaluation.

Automatic selection requires both fields. A human may select `technicalEligible=true, recommended=false` only after acknowledging the exact current warning codes. The selection is bound to `runId + candidateId + sha256`; its failed scores, defects, and gate evidence remain unchanged and visible. Missing, corrupt, unsafe, stale-bound, hash-mismatched, unprocessable, or incomplete assets can never be overridden.

Official output requires a source-faithful canonical character and a structurally complete set of action rows. Image-generated Provider rows retain `row-real` and their configured action and package review gates. Video-generated rows use `video-direct-use`; they retain source/task/path/hash and runtime conversion integrity, while video-art appearance and motion do not receive a quality verdict. Registered canonical rigs may use `approved-rig` only with source, driver, manifest and runtime-pixel integrity plus the configured technical and visual gates. Copied idle frames, unregistered transforms and research probe assets remain preview fallbacks.

This implementation contract does not claim `production-art-ready`. Real Provider requests, visual inspection, optional identity-checkpoint rehearsal, GIF/contact-sheet/atlas review, and final import/activation checks must be verified independently for the relevant target build.

Optional action generation conditions new videos on the default idle checkpoint after checking its plan, identity, scale, processor and quality-profile bindings and its frame hash. Initial idle still uses the canonical; paid-task recovery preserves its original first frame. Native exports use the actual displayed idle anchor at both boundaries of each non-idle action, with alpha-correct blends limited to 180ms or one quarter of the clip and a shared idle body height. Frame count, total duration and middle performance are retained. Mirrored left running retains the original orientation of asymmetric idle markings. These are conversion and playback rules, without a video visual quality gate. Clips shorter than five frames retain their original boundaries. Image-only or mixed-source exports retain the compatibility renderer and do not gain native-video boundary blending.

## 2. Production state machine

```text
source image
  -> validate and copy into host-owned run storage
  -> Hatch Pet structured sprite plan
  -> canonical candidate pool
  -> deterministic candidate QA
  -> one canonical comparison evaluator board
  -> code-owned per-candidate visual gates
  -> automatic recommended canonical selection or hash-bound human choice
  -> optional awaiting_identity_review when requireIdentityReviewBeforeActions=true
  -> idle candidate pool
  -> lock character scale profile
  -> default-idle package/atlas QA
  -> image route: source/canonical/contact-sheet/atlas evaluator board and recommendation
  -> video route: package and runtime-integrity checks only
  -> ready_for_review
  -> explicit human approval
  -> explicit import
  -> optional activation
```

Public Create states include:

- `generating`: planning, candidate generation, processing, evaluation, or packaging is active;
- `awaiting-identity-review`: optional configured checkpoint; canonical candidates are visible and no action request has started;
- `recovery-required`: required idle failed; paid assets are retained but no runnable pet may be imported;
- `review-required`: the accepted action/package result is ready for human review;
- `completed`: an explicit import completed.

The Create pane polls durable run/checkpoint state during identity acceptance and repairs. It shows stage, current action, candidate counts, pass/fail/omitted state, reason codes, retained assets, prompt evidence, and the next legal user action.

### 2.1 Generation readiness gate

Before a full-pet run is drafted, the Host must establish both of these independent prerequisites:

1. the configured image Provider is healthy and has an eligible image model;
2. Hatch Pet Agent is enabled, has an effective saved key and model, and passes the bounded structured-tool capability probe.

Static Hatch Pet readiness is exposed to Create using only `ok`, `code`, `message`, `enabled`, `configSource`, `provider`, and `model`. The renderer uses the same snapshot to disable Generate Character and names the exact AI settings destination. The Host repeats the check authoritatively on click; renderer state is never trusted as permission to start.

If either Hatch Pet check fails, the workflow returns `hatch-pet-not-ready` before `draft-task`. It must not create or confirm a run, dispatch an image request, consume a reference token, or report the failure as human review. A capability failure is a generation preflight failure and tells the user to repair the Agent configuration before retrying.

The structured-tool capability probe allows 60 seconds per call. A timeout, transport interruption, HTTP 408, or Provider 5xx response receives at most one immediate retry with the same configured model and the same request contract. Other 4xx responses and structurally valid `supported=false` results are not retried. Both attempts failing remains an explicit preflight failure.

This gate applies to the quality-first full-pet path because its planner and evaluators are required dependencies. The separate legacy single-action path does not call those components and remains available when Hatch Pet Agent is disabled. No path auto-enables the Agent or silently changes the user's model configuration.

## 3. Entry-point cutover

All production full-pet entry points stamp or require `pipeline: quality-first-v1`:

- Create → New Character;
- conversational Creator Studio full-pet drafting;
- `run-step` for Provider-backed full-pet runs;
- optional `accept-identity` when the saved Hatch Pet setting requires a pre-action identity checkpoint;
- `retry-identity`;
- `retry-action`;
- Creator Studio dashboard identity/action repair routes.

A Provider-backed full-pet run that requests `legacy-keyframe-v1` fails with `legacy_full_pet_pipeline_removed`. The former separate action start/peak keyframe chain and direct raw 1xN row chain are not legal production full-pet paths. The existing single-action feature retains its dedicated legacy implementation and is not part of this full-pet cutover.

## 4. Non-negotiable Provider contract

The workflow accepts exactly one source image. Every creative image request:

1. uses `/images/edits`;
2. carries exactly one validated local reference image;
3. uses the multipart field `image`, never `image[]`;
4. requests `n=1`;
5. fails closed on zero or multiple returned outputs;
6. writes every returned paid output before downstream validation;
7. uses a Provider-neutral prompt compiled from typed code-owned fields.

Each request therefore carries at most one image attachment. When several visual cues are needed, code must compose them into one local composite reference board before the request; it must not send multiple attachments.

The upstream prompt contains no OpenPet terminology, run/action IDs, internal reference roles, filesystem paths, credentials, transport instructions, or unrestricted planner prose. It describes only:

- the requested canvas and invisible grid;
- the visible character and attached reference board;
- ordered frame poses expanded from a registered motion preset;
- fixed identity, scale, anchor, and continuity requirements;
- visible exclusions such as text, borders, scenery, floor, and cast shadow.

Planner-authored free text never reaches the image Provider.

## 5. Planning and budgets

The Hatch Pet model proposes a strict plan. Code accepts only registered:

- character morphology classes;
- official action IDs;
- motion preset IDs;
- bounded `intensity` and `leadSide` values;
- fixed layouts and frame counts.

Code expands each preset into the complete immutable frame plan and hashes it. Unknown fields, free-form poses, wrong frame counts, unknown actions, and invalid layouts are rejected.

The production planner must return the complete generated-action set (`idle`, `running-right`, `waving`, `jumping`, `failed`, `waiting`, `running`, and `review`) exactly once. `running-left` remains code-derived and is never a planner or Provider job.

Default worst-case limits are:

```text
creative dispatches             36
Provider HTTP calls             72
planner calls                   34
evaluator calls                 68
internal elapsed budget         43,200,000 ms (12 hours)
command watchdog                43,500,000 ms
same-model transport retry      at most one within the operation deadline
```

Planner, evaluator, and image Provider HTTP usage is host-owned and persisted under `runs/<runId>/budgets/ledger.json`. Every image bridge call reserves before dispatch and records success or failure afterward, so a same-model 524/transport retry consumes a second Provider-call slot. The Create diagnostics expose only sanitized limits, usage, failures, and remaining counts; plugin-supplied ledgers are not trusted.

Operators may configure total Provider and evaluator call limits from 1 through 400 in Control Center → AI → Hatch Pet. Defaults remain 72 and 68. Raising a limit preserves settled usage, failures, reservations, accepted action bindings and per-artifact attempt limits; it grants only the additional call capacity. HTTP, reverse-channel contracts, runtime normalization and the demo configuration use the same maximum. A local capability-contract rejection still counts as a failed reserved attempt even when it prevents an upstream request.

Sprite visual evaluation allows 120 seconds per model call because its single review board may be several megabytes. The transmitted JPEG is bounded to1536px on its longest edge. Region rectangles are mapped from the original board to the actual encoded dimensions using shared rounded edges; out-of-bounds or incomplete source geometry is rejected. The request declares both source and encoded dimensions, and runtime regions describe128px source output together with whole-board reduction. Original board bytes and hashes remain the audit authority. `maxEvaluationAttemptsPerArtifact` is the total call limit for one artifact (default 3, configurable from 1 through 3). Within that limit, a timeout, transport interruption, HTTP 408, or Provider 5xx response may retry with the same model and unchanged request; every attempt consumes an evaluator-call slot. Invalid structured output may receive repair requests until the artifact attempt limit is exhausted. Non-transient 4xx responses are never retried, and exhausting the attempt limit fails closed without weakening the visual gate.

Action and final-package visual acceptance requires confidence of at least0.80 and overall score of at least80. Component scores remain diagnostic; a major visual defect still triggers repair even when the overall score passes, and a blocking defect or unreadable board prevents acceptance. For a prepared single action pose, `action-unreadable` is diagnostic because motion readability is judged on the complete sequence; major identity, anatomy, completeness, and style defects still trigger repair. These rules supersede older notes below that refer to every profile dimension as a separate action or prepared-pose veto.

Generated images and backgrounds retain perceptual visual review; do not compare corresponding pixels or require identical outlines. Video-model action sequences use direct-use policy: the first technically processable candidate is adopted without pixel comparison, motion/identity scoring, visual evaluator calls, action readability gates, or artistic repair retries. No model comparison runs by default. If a comparison option is added or explicitly configured, it may rank up to three model candidates as preferences only and must never reject them all. Video frames are converted to runtime cells without a fixed jump-excursion cap; the complete trajectory is fitted only as needed to stay inside the runtime canvas. Processing checks file safety, hashes, decodeability, and the dimensions and frame counts required by the atlas. SHA-256 hashes are integrity evidence, not visual-quality scores.

## 6. Canonical identity pool

Canonical generation makes three initial paid dispatches and permits a fourth dispatch when the initial pool contains a duplicate or technical generation failure. Registered diversity strategies may emphasize balanced fidelity, silhouette readability, or small-scale detail, but may not change identity, viewpoint, proportions, palette, accessories, or rendering medium.

The first three dispatches use the registered balanced-fidelity, silhouette-readability, and small-scale-detail strategies. If those calls produce fewer than three distinct eligible candidates, dispatch four is an explicit `duplicate-replacement` using `identity-safe-alternate-neutral-v1`; it requests a visibly different calm neutral presentation through small source-compatible limb separation and a subtle natural head angle while preserving identity, proportions, markings, accessories, view, palette, lighting, and rendering style. It is not allowed to repeat the first prompt, introduce an action gesture, or weaken the duplicate gate.

Candidate distinctness uses actual image content as ranking and review evidence:

- 64-bit perceptual hash;
- 8x8 alpha-mask descriptor;
- normalized silhouette/centroid and three-band color identity descriptor;
- mean-color descriptor.

Encoded-file hashes or candidate names are not used as visual proxies. Perceptually duplicate outputs remain retained as paid evidence. A duplicate is not automatically a bad asset and does not lose quality eligibility merely because its presentation resembles another candidate.

Every technically usable paid candidate, including duplicates, is composed with the source into one fixed 3072x2048 canonical comparison board. The board supports one through four candidate regions. The evaluator returns one strict score record per candidate region. Code independently reapplies identity, silhouette, small-scale, completeness, style, confidence, and overall thresholds to each candidate. An overall model recommendation cannot turn a failing candidate into a passing candidate.

At least one recommended candidate is sufficient for automatic selection. Recommended candidates are ranked deterministically by overall score, then identity score, then stable candidate ID. The winner becomes the unique `selected-anchor`; other recommended candidates remain `alternate` or `duplicate-alternate`. A technically usable quality failure remains `selectable-with-warning`, not `unusable`. All downstream anchor grids, action reference boards, checkpoints, package hashes, and action Provider requests bind only to the automatically or manually selected anchor.

When no candidate is recommended but at least one is technically usable, the run pauses at `awaiting_identity_review` so the owner can select a warned candidate or retry identity generation. Only when no candidate is technically usable does the run fail closed with `canonical_identity_candidates_unusable` and phase `identity-generation-failed`. Create exposes every retained paid candidate, its safe relative asset path, disposition, duplicate binding, evaluator evidence, technical blockers, and quality warnings. A running backend progress message is never presented as a failure reason.

By default `requireIdentityReviewBeforeActions=false`, so the selected anchor immediately continues into `idle` and the only mandatory human art boundary is the final review. When the setting is explicitly enabled, the run enters `awaiting_identity_review` and exact `runId + candidateId + sha256` acceptance is required before action generation.

Candidate cards show:

- 128-pixel preview access;
- candidate ID and exact sha256 binding;
- independent technical eligibility and recommendation state, score, model, warning codes, and hard blockers;
- safe relative evidence paths.

No action Provider request is legal before deterministic selection or, when configured, exact human identity acceptance.

## 7. Action generation

After canonical selection (and optional identity acceptance), the initial run generates only `idle`, locks the default scale profile and builds an immediately usable package. The full action plan remains hash-stable as the catalog binding; it is not a request to generate every catalog entry. Additional actions are requested one at a time. `running-right` also derives `running-left` as a paired update. Each requested action uses:

- one 1536x1024 action reference board containing the repeated canonical anchor grid and source detail;
- a square 1024x1024 Provider canvas;
- a fixed invisible multi-row layout;
- two strategy-distinct initial candidate requests;
- at most one duplicate replacement;
- at most one reason-directed repair candidate.

Candidate generation, deterministic processing, code QA, visual evaluation, and persistence are isolated steps. Processing or evaluation failure on one candidate does not hide that candidate or prevent comparison with the other candidate. Perceptual duplicates remain paid candidates and still enter processing and evaluation; diversity is comparison evidence, not a quality failure.

Automatic action selection requires both deterministic process completeness and the code-owned evaluator recommendation. It uses evaluator overall score, then identity distance, then a stable candidate ID tie-breaker. The owner may instead reuse any retained technically usable action candidate after acknowledging its exact warnings; this performs deterministic local materialization and makes no Provider or evaluator request. The failed quality result remains failed evidence. When fewer than two candidates are perceptually distinct, the accepted result records `diversityStatus=degraded` and warning `action_candidate_diversity_insufficient`, but continues without weakening any quality threshold. Technically unusable paid candidates remain visible but disabled.

Selecting a retained `idle` candidate rebuilds the scale profile and invalidates every profile-dependent action. Selecting `running-right` rebuilds the deterministic `running-left` mirror. Selecting any other action rebuilds only that action checkpoint and package. Explicit replacement keeps the accepted action and package live until the new action and package are ready; unusable output, Provider interruption, or package failure restores the old published checkpoint and keeps attempted paid evidence in the repair archive. Restarted Create state is restored from the durable run store.

An action retry following the former diversity hard gate reloads hash-verified retained candidate records and evaluates those paid raw sheets before issuing another image request. If a recovered `idle` candidate passes before a scale profile exists, the runtime reconstructs and persists `character-scale-profile.json`, then publishes the default-idle package. Optional actions remain unscheduled and can be generated independently afterward.

Final-package visual feedback can trigger one bounded repair round per durable run when the evaluator reports a major defect on a declared `sequence-<actionId>` region. The runtime persists the consumed round and board/evidence binding before dispatch, then requests one fresh candidate only for each localized optional action and runs the full action gates again. A repaired `running-right` is mirrored and validated before either directional checkpoint is replaced. Package and QA attempts use unique output directories, so a failed repair leaves the prior package bytes available. Global, idle, unknown, blocking, unreadable, low-confidence, or unlocalized failures stop without automatic generation; budget and persistence failures also stop. Human-selection advisory behavior is unchanged, and the second package evaluation is final. See [the implementation plan](superpowers/plans/2026-11-13-final-package-action-repair.md).

The renderer-safe progress view retains final-package repair status (`in-progress`, `completed`, or `interrupted`), consumed-round state, localized optional-action targets, bounded visual defect codes, the source board hash, and an in-run evaluator evidence path. Control Center exposes these signals even when no accepted package exists yet. Unknown targets, arbitrary Provider error text and out-of-run paths are filtered before the UI receives them.

Host checkpoint publication prepares each row in an immutable `quality-first/frames/<actionId>/<revisionId>/` directory. Accepted results with missing or empty selected frames fail before publication; a later frame decode failure cannot overwrite a previous accepted row. Final-package directional repair prepares both rows and publishes them in one atomic checkpoint-file update. Mirror source frames also have revision directories. Failed preparation retains the prior checkpoint and pixel hashes, and successful replacement keeps the old revision available for evidence and recovery.

`running-right` and `running-left` form an atomic pair. `running-left` is never generated independently: it is a deterministic framewise horizontal mirror of an accepted `running-right` result, receives its own checkpoint and official-row QA, and is invalidated whenever `running-right` is repaired. The workflow does not issue a separate Provider request for `running-left`.

Image-sheet directional generation prepares a quality-checked side-contact keyframe from the accepted canonical before candidate generation. The video route uses the hash-verified default idle frame for optional actions and the canonical for initial idle; it sends the requested motion without image-pose generation or review. The image pose contract preserves the source character's original limb count and anatomy, with head and body following the travel direction. Image sheets use that pose in the primary anchor grid and the canonical as secondary appearance detail; each paid candidate retains the pose and composed reference board as hashed artifacts. A rejected image-pose preparation stops before sheets and never falls back to the frontal canonical. The eight generation and review phases explicitly exchange near/far support and recovery roles in the second half, keeping contact, passing and push-off readable without changing the source limb count. Directional image processing remains scoped to its own binding; unrelated accepted actions and the idle scale profile remain reusable. This does not enable the restricted biped rig for image-sheet or quadruped repairs.

Dark neutral background cutout uses a conservative18 RGB-distance threshold when backdrop luminance is below64 and saturation below38. The previous86-distance threshold could flood-fill connected dark brown outlines together with black. Light and chromatic backdrop handling, connectivity, minimum removed/remaining areas and transparent-input behavior remain unchanged. Image work26/jump22 bindings cover this processing correction; already accepted rows are reused unchanged. Offline replay of retained raw jump pixels verifies contour preservation without rescoring rejected art.

Image-sheet jumping prepares a quality-checked grounded crouch with the greeting appendage lowered before rendering sheets (image binding22). Image jumping22 also prepares a distinct airborne apex with the existing support limbs folded beneath the torso, directly editing the complete grounded crouch while using the canonical as its independent technical quality reference. Image jump22 scopes its named apex source to existing limb-joint edits, flexing front elbows and folding supports while retaining the crouch head/torso/tail pixels, position and scale. Its reference-gated composition retains the crouch canvas framing instead of imposing a new78% occupancy/lower-center placement; whole-body vertical trajectory belongs to the downstream five-frame sheet. The video route starts from the default idle frame and applies no post-generation jump-height target or visual acceptance threshold. The apex input explicitly retains lowered forelimbs, avoiding a competing canonical greeting pose. Its named image crouch preparation specifies deep support-joint flexion and chest/pelvis approaching planted feet without shrinking the head or torso; quadrupeds bend front elbows and rear hocks rather than keeping straight forelegs and an upright seated chest. The complete219-character moment survives the existing240-character bound, fallback and soft retry. Generic/video jump start wording stays unchanged. Image jumping22 additionally requires budgeted canonical visual approval of the crouch before apex generation, and of the apex before any sheet dispatch. The bounded jump-crouch/jump-apex intents authorize only lowered greeting appendages and support-joint articulation; original identity, silhouette, style and all canonical thresholds remain in force. It reuses the work hash-addressed source retention, board/verdict evidence and unchanged-rejected-board refusal. Approved downstream references consume immutable reviewed pixels. Image jump22 may resume an already approved crouch or apex only within the same run and canonical hash. Recovery requires the exact start/peak pose intent and verifies immutable source, board, verdict and original evaluator evidence, reconstructs an identical canonical review board, rechecks current canonical scores/confidence/defects and reruns current keyframe mask QA. Missing, changed, rejected or technically invalid evidence falls back to fresh preparation. Verified recovery makes no Provider or evaluator call and retains all four hashed evidence artifacts; a restored apex must be distinct from its crouch and carries the current conditioning-source evidence. Video and work starts do not use this recovery. Rejected or unavailable source reviews stop the action; source approval does not establish jump or final acceptance. A rejected apex stops before sheets. The five-phase landing beat explicitly plants the original support tips flat at the original baseline before lowering the torso and flexing support joints to absorb impact. Hanging or hovering support tips are forbidden in this contact beat; it is distinct from the airborne takeoff reach. Image generation, individual review and final-package review use this landing intent with the image route thresholds; video-model actions use direct-use policy. Its sheet board places full canonical identity on the left, crouch above-right and apex below-right; both pose sources and the actual crouch conditioning-source hash are retained. Its prepared poses supply geometry only; canonical detail controls identity and rendering style, including texture, pixel structure when present, edges, outlines and shading. Prepared image actions use a canonical-primary reference board: canonical detail occupies the full1024px left area while the prepared pose grid occupies a512px auxiliary area on the right. The typed region descriptions match that layout; unprepared actions retain the original board. The same authority split applies to prepared work and directional image sheets (image bindings19 and9); the video route bypasses these image-pose preparation stages. Work image sheets use two distinct QA-prepared pose examples instead of a repeated grid: contact above and lifted tip below on the right, each in a512px square. Peak generation follows the prepared contact using a canonical-primary/contact-secondary board, with canonical identity also serving as its independent QA reference; a rejected peak stops before sheets. Image work binding26 retains budgeted canonical visual review of each technically approved source pose before it can condition the next stage: contact before lift, and lift before sheets. The evaluator receives a code-owned work-contact/work-lift intent to distinguish authorized articulation, downward gaze and the connected tablet from identity or rendering drift. All original canonical visual thresholds apply; unavailable or rejected review stops downstream generation. Before review, source bytes are copied to hash-addressed files, including rejected/unavailable preparations; approved conditioning uses those retained bytes so later Provider path reuse cannot change them. Source/canonical/board hashes and full verdicts are retained with every image/rig candidate. An unchanged rejected source board retains its verdict without another paid evaluation. Work articulation may naturally hide greeting pads, while preserving the original limb count. The back of the working appendage faces the viewer; its underside faces the screen. A separate bounded clause states this orientation and forbids additional holding/resting appendages, preserving the complete motion contract within its existing clause bound. Source review explicitly traces task/gripping appendages from shoulder to tip and rejects additions as identity drift. This source gate does not establish action or final-package acceptance. Both pose sources and the board are retained with each generated candidate. Image work26 start permits a small downward neck rotation while locking face design, skull width and eye shape; its bounded moment aims pupils at the screen instead of the viewer. Lift and sheets preserve that prepared downward head angle rather than freezing the viewer-facing canonical angle. Video direct-use actions bypass this image-pose review chain. Work preparation and sheets preserve eye shape while allowing focused downward gaze at the task screen; locking the canonical viewer-facing eye direction would contradict task focus. Work hover phases lift one paw-height above the screen interior while remaining below the chin; hover/press separation must remain visible at128px. Both tap phases contact the interior below the rim with pads toward the screen. Accepted review bindings remain unchanged. A rejected preparation stops before sheets. The five generation/review beats specify crouch, push-off, folded feet at apex, landing and recovery with fixed skull width and torso length; greeting paws and body stretching are forbidden. Processing uses one shared runtime scale and, if needed and feasible, one vertical translation for the entire jump trajectory. The registered five-phase image jump additionally places anticipation, landing and recovery on one support baseline, preferring the standard90% runtime baseline when the trajectory fits. Each grounded pose may translate by at most16 runtime pixels; larger requested corrections fail technical QA. Airborne relative placement and body dimensions remain unchanged. Metadata retains the support policy, requested/applied corrections, rejection flags and actual output trajectory. Generic jumps keep shared-offset placement; trajectories that cannot fit fail rather than shrinking or independently clamping poses. Image jump22 uses a fresh Provider sheet for its existing repair slot, so all five phases can articulate rather than translating/rescaling one grounded crouch. Existing canonical-only/prepared jump rigs and the video jump route retain their original implementation and export validation. Jump preservation retains anatomical dimensions and limb count while allowing joint articulation and natural self-occlusion; it does not require a fixed grounded silhouette. A pose input or technical pass does not establish readable jump acceptance.

The image-sheet `running` work state also prepares its held-task pose before generating candidates (image processing binding9). Its anchor grid uses that pose and its secondary detail uses the canonical; pose and reference board hashes are retained with each candidate. This gives the work gesture a prepared tablet contact rather than copying the canonical greeting pose. The work start pose explicitly lowers the existing greeting appendage onto the screen interior below the rim, pads toward screen, while the tablet tilts upward as a screen-up lap drawing board visible to the viewer; showing its blank back is forbidden. Its compiled keyframe includes the pose moment, and work-only identity guidance preserves anatomy without fixing the reference greeting silhouette. Accepted image-sheet `review` remains on its existing image5 binding. The prepared image pose is input evidence only: the image action and final-package visual gates still apply. Video-model results use direct-use policy. Before a fresh image attempt overwrites shared pose, prompt or sheet paths, the previous candidate scope is archived with its original hashes and decisions; deliberate diversity recovery retains its existing batch. A mismatch fails before further paid generation. Action and final-package evaluation also check retained same-run/scope/board-hash refusals against the actual board bytes. An unchanged rejected board reuses that refusal without another paid evaluation or overwriting its evidence; a genuinely changed board still requires evaluation.

## 8. Processing, scale, and package geometry

Raw Provider grids are split exactly according to the plan. The processor:

- thresholds alpha;
- performs reference-guided connected-component selection;
- records unmatched components before cleanup;
- rejects contamination, empty/used-cell mismatch, edge touch, or paste clamping;
- computes morphology-aware thickness, occupancy, centroid, root, trajectory, and scale metrics;
- applies one sheet-level scale and deterministic anchor policy;
- emits frames, processed sheet, contact sheet, GIF, metadata, and hashes.

Quality-first processing uses 128x128 normalized intermediate frames. Packaging places those frames into the unchanged official runtime cells without per-frame rescaling:

```text
atlas                       1536x1872
grid                        8 columns x 9 rows
runtime cell                192x208
normalized character frame  128x128, deterministic placement
unused cells                fully transparent
```

The accepted idle result locks `character-scale-profile.json`. All later compatible actions bind to the plan hash, canonical hash, scale-profile hash, processor version, and quality-profile hash.

Finalization first builds the real atlas and deterministic contact-sheet/GIF evidence. It then composes one fixed 2048x1536 review board containing source identity, accepted canonical identity, action contact sheet, and final atlas. The Hatch Pet evaluator scores the `final-package` schema, and code reapplies immutable package thresholds. A missing package, failed atlas QA, unsafe evidence path, or incomplete idle checkpoint always fails closed. When the package includes an explicit human quality override, a final-package visual failure is retained as `recommended=false` plus warning evidence and proceeds to human review; it does not rewrite the overridden candidate or package as quality-passed.

After that gate passes, quality-first finalization publishes the existing import contract without a compatibility bypass:

- `run.artifacts.outputDir`;
- `run.artifacts.petJson`;
- `run.artifacts.spritesheet`;
- `run.artifacts.bundle`;
- `run.artifacts.qa` and `run.artifacts.sourceImageQa`;
- canonical `run.artifacts.generatedImage` provenance whose source path and hash match the source-QA evidence.

`approve-run` and `import-approved-pet` therefore continue to enforce atlas dimensions, visible pixels, source and atlas hashes, required idle coverage, manifest presence, and pack inspection.

## 9. Official actions and partial results

| Row | Action | Frames | Policy |
| ---: | --- | ---: | --- |
| 0 | `idle` | 6 | required |
| 1 | `running-right` | 8 | optional; source of mirror |
| 2 | `running-left` | 8 | optional deterministic mirror |
| 3 | `waving` | 4 | optional |
| 4 | `jumping` | 5 | optional airborne gate |
| 5 | `failed` | 8 | optional |
| 6 | `waiting` | 6 | optional |
| 7 | `running` | 6 | optional non-directional work loop |
| 8 | `review` | 6 | optional |

An optional failure is recorded as omitted and does not block later actions. The atlas keeps the corresponding row transparent. Partial import is legal only when a real accepted idle checkpoint exists.

Partial import derives availability from current checkpoint files, not saved progress or a previous import. Every accepted frame must be a regular file owned by the current run and match its recorded SHA-256. Missing, changed, unsafe, unaccepted or incomplete frame evidence removes that action from the importable set; retained previews remain available for diagnosis. Import verifies again before composition and writes the exact verified bytes. If idle is absent or cannot be composed, it returns `idle_action_required` without installing a pack. Optional frames never supply an idle placeholder. These are file integrity checks, not video artistic quality gates.

Pet pack installation copies into a unique sibling staging directory and validates the staged content before replacing an installed version. Caught copy, validation, directory promotion or settings-commit failures restore the previous directory and pet pack settings; first-install failures leave no installed pack or metadata. A failed attempt keeps its selection available for retry. If rollback itself fails, the transaction preserves recovery directories and reports rollback errors. This covers handled failures; process-kill and power-loss recovery across directory and settings writes are not guaranteed by this transaction.

`idle` is the only required action. A missing optional action is acceptable and appears in `omittedActionIds`; every real completed row appears in `availableActionIds`. A low-quality action must not be accepted merely to make the package look complete.

The official full-pet row package counts `row-real` Provider output, an `approved-mirror` derived from an accepted directional row, and audited `approved-rig` rows. Human visual review remains required before any art-readiness claim. A partial package or `ready_for_review` state does not satisfy a request for all nine actions.

Final bundle export requires an approved or imported run even when its ID is supplied explicitly. The command revalidates existing full-pet QA, accepts only a regular file owned by that exact run and checks its published bundle hash when available. Retained failed/reviewable packages remain evidence; their existence does not authorize final export. Recovery-bundle export and explicit partial import keep their separate existing contracts.

### 9.1 Audited canonical rig repair

Reference transport preserves small inputs unchanged. For references over512KiB with both dimensions at most1536px, it first tries lossless WebP at the original dimensions and uses it only if it fits512KiB. Noisy inputs or larger canvases retain the768px lossy fallback. Transport filename, MIME, byte length and SHA describe the uploaded bytes; source files remain unchanged. This preserves fine canonical texture when it fits the existing upload budget, without establishing visual acceptance.

Canonical background removal receives the original identity reference. Prepared keyframes use their independent quality reference. Image-sheet slicing and retained-candidate materialization use the original reference: processed canonical pixels may contain residual matte edges and must not define the authored palette for that decision. After an opaque saturated or near-black matte passes the existing edge-removal gate, enclosed pixels matching that matte may be cleared only when no visible reference pixel matches the same color tolerance. Near-black uses the existing narrow RGB distance18, preserving dark brown outlines. Missing references, reference color matches, other neutral backgrounds and already transparent inputs retain conservative edge-only behavior. This handles closed hair loops without keying white body details or authored green features. Raw sheet evidence is preserved. Image processing bindings advance to idle/wave/failed5, waiting/review6, directional10, jump25 and work39 so old processed mattes cannot be reused; video bindings remain unchanged. Image candidates retain their existing technical and visual gates; video-model candidates follow the direct-use policy in section 5.

`canonical-support-rig-v1` supports `jumping`, the `running` work state, `review`, and a restricted `running-right` gait for `grounded-compact-character`. Image-sheet actions may use the rig for a bounded, user-requested image repair; video actions do not invoke it as an artistic repair route. Video candidates use direct-use policy and retain media integrity checks without temporal, identity, semantic or final-package visual scoring. Image-sheet generated sheets keep their current image QA and review behavior.

The renderer measures the canonical alpha bounds, keeps the upper source region intact and scales the continuous lower support strip through anticipation, takeoff, peak, landing and recovery. It infers the split at 84% of body height; there are no character-specific coordinates. Transparent source normalization bypasses chroma-key removal, preserving green source pixels and original gradients. This is a local render with zero Provider calls; visual evaluation still consumes the existing evaluator budget.

For the `running` work state, a continuous inverse map moves only the selected lateral appendage through two compact downward beats and an exact neutral return. The field is limited to 42–82% of source body height and the outer 22% of the selected side; the central 56%, head, opposite side and planted feet retain their source pixels. A conservative continuous Jacobian bound rejects folding before frames are written. Premultiplied bilinear sampling retains source colors and alpha. These source-relative bounds suit compact characters with lateral appendages; other anatomy still needs to pass the existing technical and visual gates.

Image work repair instead sequences its independently prepared contact and lift poses as contact/lift/contact/lift/contact/contact. Lift preparation receives one1536×1024 conditioning board: the full1024px canonical view controls appearance, while a512px contact view controls pose geometry. Typed region authority is preserved through model fallback and soft identity retry, and every candidate retains the conditioning board and source-hash metadata. Deterministic keyframe mask QA alone does not establish semantic pose or style acceptance. Work lift pose wording fits the existing240-character directive bound, so the final request retains side, clearance, downward pads and gaze, grip and planted-feet requirements through model fallback and soft retry. Work-only tablet controls are explicitly placed on the cream screen surface with a plain front edge/frame, and contact/hover target those on-screen controls; review tablet wording is unchanged. It registers each complete source with an aspect-preserving uniform scale to the contact subject height and a shared grounded baseline, without deforming the held tablet or inventing anatomy. The lift/contact correction must stay within0.8–1.25; larger corrections reject the source rather than conceal a different body. Registration policy, measured bounds, target height and both scales are retained in the manifest. Both complete source poses must have distinct hashes and compatible aspect ratios. The candidate retains immutable copies of both sources; manifest validation, checkpoint restore and portable export verify both. Initial image candidates still receive the dual-pose board, and the repair makes no additional image request. This two-pose sequence remains subject to temporal, row, action and final visual gates; source integrity alone cannot grant acceptance.

Current work contact semantics require the first, third, fifth and sixth frames to touch the screen interior: the lead tip crosses the far rim and presses the lower dark screen bar, overlapping the cream surface and partially obscuring the bar. The two lift frames retain a clear air gap below the chin. Generation, individual evaluation and final evaluation share this ordered contract. The named image source maps each original forelimb shoulder to one tip: lead on screen, opposite at the outer side grip, no additional resting tip at the far rim. Work source verdicts carry source-contract version2; older approvals cannot authorize recovery under this geometry. Original identity, style, anatomy, action and package thresholds remain required.

Image work can recover a completed source pair only when the last complete work-motion board binds the same canonical and distinct contact/lift hashes. Recovery verifies same-run pose roles, original verdicts and canonical evaluations, current score/confidence/defect requirements, transparency and keyframe technical QA, and rebuilds identical source-review and motion boards. Changed, missing, out-of-directory, obsolete or mismatched evidence falls back to fresh reviewed generation. Four hashed original evidence artifacts per pose accompany subsequent candidates. This saves source-generation calls but cannot turn a rejected action board into an accepted one; identical rejected boards retain their original refusal without another paid review. Current work processing bindings are image30/video26; unrelated accepted action bindings remain scoped to their own behavior.

For `review`, a continuous upper-body inverse map produces left observation, right comparison, an acknowledgement nod and a neutral return. A smooth neck-to-torso blend keeps the lower body fixed; premultiplied bilinear sampling preserves source colors and alpha.

Image work and inspection rig frames use one shared source envelope, scale and placement during normalization. Independently centering each changing silhouette would move the untouched head and feet. This source-coordinate mode requires identical source canvases and is enabled only for these two rigs; video results use the direct-use runtime conversion path. Work binding 16 and review binding 17 invalidate their older action checkpoints while preserving unrelated accepted rows, the idle scale profile, registered motion driver and plan hashes. These checks apply to image-sheet and canonical-rig results; video-model results use the direct-use policy.

For `running-right`, the existing quality-approved side keyframe is required separately from the canonical identity. A restricted flat warm-body/orange-foot biped renderer segments source parts, alternates stance/swing legs and adds two-segment knee connectors in matching template colors. It retains eight contact/down/passing/flight phases, with action-relative normalization preserving bounded bob; the original grounded row/visual gates still apply. It is not a universal anatomy or palette renderer: missing separable parts reject before output. The renderer captures the validated pose bytes once, saves a candidate-owned `pose-source.png`, and binds this immutable copy in the manifest, artifacts, checkpoint reuse and portable export. Shared Provider keyframe paths may be overwritten by later attempts; they are not a retained rig dependency. The separate pose hash and canonical hash remain mandatory. Only right/left processing bindings advance; accepted unrelated rows and registered driver/plan hashes remain valid. Left is mirrored from an accepted right row.

The manifest binds the canonical bytes, registered motion driver, source frames, normalized review frames, runtime frames, metrics and artifacts. The original 128×128 runtime pixels and the complete padded 192×208 pixels have separate exact hashes because transparent compositing can round RGB channels. Candidate persistence verifies the manifest artifact and action scope. Checkpoint reuse, retained selection, row packaging and export revalidate the source and pixel evidence against the accepted canonical. Retained selection restores the audited frames without reslicing the raw sheet. Row QA may not silently modify a rig after it was evaluated.

The final ZIP includes a `generation-audit/` tree containing the manifest, source, review/runtime/packaged frames and artifacts. `pet.json.actionGeneration` records row quality, provenance, evidence root, atlas row and retained frame paths. The evidence remains independently verifiable after export. An `approved-rig` label without valid evidence fails closed. Existing accepted Provider rows retain their processing bindings.

If idle fails, generation stops in `recovery-required`. It does not create an idle placeholder or a misleading runnable pet.

## 10. Evidence, retries, and recovery

Every candidate record is atomic and hash-verifies each referenced artifact. Evaluator evidence is bound to the review-board hash, so candidates and actions cannot overwrite one another's evaluation files. Legacy canonical records without decision fields may recover technical eligibility only from a current in-run file whose hash matches. Legacy action records require verified `raw-sheet`, `processed-sheet`, `contact-sheet`, and `gif` artifacts before they become selectable; legacy `eligible` alone is never authorization.

Identity retry:

- archives the prior run, candidates, prompts, evaluations, quality-first package, scale profile, and checkpoints;
- invalidates all dependent action checkpoints;
- preserves paid evidence;
- generates a new canonical pool, deterministically selects the best passing anchor, and continues automatically unless the saved optional identity checkpoint is enabled.

Action retry:

- archives the requested action raw candidates, candidate records, processed frames, reference boards, prompts, evaluator evidence, packaged frames, and prior package evidence;
- invalidates only that action, plus `running-left` when repairing `running-right`;
- reuses the accepted canonical identity and locked scale profile;
- regenerates only the requested action candidate pool;
- rebuilds package evidence.

When a reason-directed repair moves the initial candidate revision, every candidate record path is rewritten to the immutable archive location before the repair candidate is persisted. Paid evidence links therefore do not point at a directory that has been moved or overwritten.

Idle failure writes `runs/<runId>/recovery/recovery.json`. The manifest lists every retained run file using only safe relative paths, sha256, and byte size. Creator service verifies the manifest's own hash before exposing it as an exportable recovery bundle.

No renderer-facing view includes absolute paths, secrets, raw Provider payloads, or unbounded prompt text.

The video route distinguishes terminal upstream rate limits and service unavailability from rejected motion content. A terminal task whose retained error reports rate limiting/429 or provider unavailability fails with `video_provider_rate_limited` or `video_provider_unavailable`, `retryable=false`, and its accepted task ID and stage. This stops both whole-video retry and creative replacement while retaining failure evidence. It does not imply automatic future scheduling, an accepted action, or a switch to image generation. Same-task polling/content read retries and ordinary bounded content-failure behavior are unchanged. The real [Doro missing-action video attempt](release-evidence/creator-workflow-host-smoke/2026-11-14-doro.md#missing-action-video-attempt--2026-11-14) records the upstream outage and accounting.

### 10.1 Doro feedback: failure isolation and consistent package review

The [Doro feedback implementation plan](superpowers/plans/2026-11-14-doro-pipeline-feedback.md) follows the real [Doro acceptance evidence](release-evidence/creator-workflow-host-smoke/2026-11-14-doro.md): canonical 97, three accepted actions, and final package 78 with major idle/waving readability defects. Single-action scores of 94 and 93 do not override that package rejection.

An initial `jumping` or stationary-work `running` preparation that still throws `action_pose_visual_gate_failed` after the optional bounded preparation repair below, with a safe verdict path under the current run's action reference directory, becomes a failed action result. The orchestrator persists that failure, retains its relative evidence link in internal run state, and continues independent actions before normal final-package evaluation. It does not generate a placeholder or relabel the action as accepted. Missing or unsafe evidence, idle failure, budget refusal, changed source hashes, checkpoint persistence failures, unknown errors and refusals during final-package repair still stop the chain.

Official final-package boards filter and compact the atlas's declared available rows in official order. All used frames remain visible, sequence IDs still identify their original actions, and every selected row uses a shared atlas crop and scale. This preserves airborne displacement and exposes real size drift. Partial proofs use up to 256 pixels per row within the existing 1536-pixel proof-height cap; a full nine-row proof and nonofficial-image fallback retain their layout. Available action IDs must be nonempty, unique official IDs. Board metadata and evaluations remain bound to the new board's hash; old rejected boards and verdicts remain intact.

Individual and package evaluation now share the same idle policy: a natural blink with a still body is a complete idle action. The 80 overall / 0.80 confidence requirement and major/blocking defect policy are unchanged.

Offline Doro replay retained all 18 accepted frames and verified unchanged source, canonical, atlas, QA and frame hashes. The board changed from 2048×2048 to 2048×1280, with sequence bands growing from 170 to 256 pixels. The actual encoded evaluation image is 1536×960. Replay scripts, board metadata and hashes are in the task evidence directory `doro-feedback-2026-11-14/` alongside the original `doro-2026-11-13/` evidence. No paid call or fresh visual verdict was made for this replay; Doro's last real final-package verdict remains 78 and failed.

The [prepared-pose repair implementation plan](superpowers/plans/2026-11-14-prepared-pose-repair.md) adds one durable directed repair opportunity to image jump/work preparation, shared by its start and peak poses per run/action/canonical. Eligibility requires a retained repair verdict with confidence at least 0.80 and only localized, recognized major style, identity, silhouette, consistency, completeness or small-scale defects. The exact original evaluation, retained source, canonical and board must agree by hash and content. Instructions come from fixed code mappings; score-only or single-pose action-readability diagnostics, blocking/unknown defects and unreadable boards do not authorize spending.

Before generation, an exclusive reservation and copies of the canonical, rejected pose, board, verdict and original evaluation are retained in `prepared-pose-repairs/`. An interrupted or failed attempt consumes the slot. The extra logical generation uses unique prompt/output paths, disables the soft identity retry and keeps normal Host routing retries and Provider/evaluator budget accounting. Byte-identical output is not rescored, and a changed pose must pass the original strict review. Source and audit hashes are rechecked after generation and review; accepted repairs retain their audit artifacts through source reuse, candidate evidence and retry archives. The live reservation remains in place when archives are copied.

Offline inspection of the real Doro verdicts found the 74-point jump crouch eligible for style/consistency repair; the 76-point work contact had only an action-readability diagnostic and was ineligible. `doro-feedback-2026-11-14/prepared-pose-repair-replay.json` records this eligibility replay with zero paid calls and zero new reservations. This is eligibility evidence, not a regenerated pose or an improved score. Focused repair/Host/backend/orchestrator/evaluator/workflow regressions passed 346 tests; the integration fixture covers retained rejection, directed regeneration, strict review and source restoration using actual review boards with mocked generation/evaluation.

Remaining quality work should proceed in separate measured loops:

1. Add an explicit anatomy/support profile to planning and conditioning. Doro is classified only as `grounded-elongated-character`; the plan has no explicit fore/hind support contract. Working/review gestures currently mandate a held tablet. Before specializing these gestures for a quadruped, define supported articulation and preserve the original limb count instead of assuming free human-like hands.
2. Exercise the implemented bounded prepared-pose repair on a fresh paid run, measuring actual pose quality and calls while preserving the original Doro evidence. A successful mocked repair must not be reported as improved real art quality.
3. Diagnose `cell-edge-contact` from raw cell boundaries before changing padding. A clipped source must remain rejected; fitting it into a smaller canvas cannot restore missing anatomy.
4. Perform a fresh, hash-bound package evaluation after new accepted action bytes are generated. Offline rendering and mocked regressions establish pipeline behavior, not improved art scores or a production release.

## 11. Human authority

The model and deterministic gates may only propose, score, reject, omit, or request repair. Human actions remain explicit:

1. optionally select canonical identity when the pre-action checkpoint is enabled;
2. inspect the selected anchor, recommended alternates, warned selectable candidates, technically unusable candidates, and action assets;
3. approve the final art result;
4. import the pack;
5. optionally activate it.

The product is personal software, but hash binding and durable evidence still prevent accidental approval of a different candidate or stale artifact.

## 12. Verification boundary

Focused development tests cover strict planning, budgets, reference boards, processing, scale profiles, diversity evidence, one-to-four-candidate comparison schema, deterministic anchor selection, optional identity pause, code-owned gates, action orchestration, repairs, recovery manifests, renderer-safe diagnostics, IPC, and Create UI contracts.

The final-package localized-repair implementation has focused regression coverage for Pip's waving style defect, target mapping, one-candidate action repair, mirror failure ordering, durable round consumption, budget refusal, unchanged accepted checkpoints, fresh package evaluation and preservation of prior package/board bytes. These mocked tests establish code behavior only; they do not establish fresh Provider image quality or a production deployment.

The independent test task must still run:

- `npm run check:syntax`;
- `npm run test:core`;
- `npm run test:control-center`;
- `npm run test:core:all`;
- real Provider evidence confirming one reference and `n=1` for every request;
- canonical candidate visual comparison and selected-anchor inspection;
- full action contact-sheet/GIF/atlas inspection;
- identity/action retry rehearsal;
- partial import and recovery export;
- explicit approval, import, and activation.

Until those checks pass on the final integrated commit, the correct status is **implemented but independently unverified**.

Archived host-path evidence remains available at `docs/release-evidence/creator-workflow-host-smoke/2026-07-04T21-38-29-834Z-dev8-acceptance/` and `docs/release-evidence/creator-workflow-host-smoke/2026-07-04T21-56-30-104Z-main-acceptance/`. It proves the historical host request path, not production art quality or the newly changed canonical-selection behavior.

The [Doro quadruped acceptance test](release-evidence/creator-workflow-host-smoke/2026-11-14-doro.md) records real image/evaluator calls, the enclosed-matte regression and a failed full-pet verdict. Its three accepted actions do not establish nine-action or final-package acceptance.

## 13. OpenPet 2.0 multi-mode Creator flow & rig pipeline

Alongside the existing video-sprite (`video-sprite` / `sprite-atlas`) and image-sheet (`image-sprite`) pipelines documented in Sections 1–12, OpenPet 2.0 (Waves 13–16) adds dual-track parametric rig creation and community rig import under Pet Pack Schema v2 (`packages/shared/runtime/rig/` and `apps/desktop/src/stage/`):

- **Multi-mode Creator & import paths**:
  - **Video Sprites (`video-sprites` / `video-sprite` -> `sprite-atlas`)**: existing Muse/Grok Video-to-Sprite 120-frame native playback path (retained unchanged as documented above).
  - **Live2D Open (`live2d-rig` -> `live2d-open`)**: MIT `openpet-rig-v1` parametric head/eye/mouth/physics rig generated from a single portrait with `warpGrid` FFD, `clippingMask`, `blendMode`, 5-vowel lip-sync, and HitArea reactions.
  - **2D Skeleton/Spine (`skeleton-spine`)**: MIT `openpet-rig-v1` anatomical 2D bone tree with inverse-distance LBS weights and 2-bone analytic IK constraints for full-body locomotion.
  - **Rig Import (`rig-import` -> `skeleton-spine` or BYO `live2d-cubism`)**: community Spine 3.8–4.2 `.json` + `.atlas` packs imported into `openpet-rig-v1` via `packages/shared/runtime/rig/spine-importer.cjs`, or Track 2 `.model3.json`/`.moc3` packs rendered via dynamic user-supplied BYO `live2dcubismcore.min.js` (`apps/desktop/src/stage/live2d-cubism-stage.js`; proprietary Core is never bundled in OpenPet).
- **Single-image layer decomposition backends (`decomposeBackend`)**:
  - `hybrid-quality`: See-Through base semantic layers paired with API refinement for expression/open-mouth/eye states.
  - `see-through-http`: calls a configured `tools/see-through-worker/` HTTP FastAPI worker (local RTX 3070 8 GB `low-vram-rtx-8gb` or Colab Pro+ A100/L4 `full` zero-tunnel relay), with bearer credentials stored in Shell `SecretService`.
  - `api-multiscale`: cloud VLM landmark + single-hop multi-scale part generation and cutout.
  - `psd-import`: binary 8-bit RGBA raw/RLE PSD layer reader or PNG layer folder + `layers.json`.
  - `fixture`: offline deterministic mascot layers for CI and headless verification.
- **7-Gate Rig QA & 3×2 contact sheet review**:
  - `packages/shared/runtime/rig/rig-qa.cjs` runs seven automated gates (`schema-valid`, `mesh-integrity`, `alpha-coverage`, `motion-distinctness`, `physics-stability`, `ik-validity`, `hit-areas-valid`) and renders a 3×2 multi-pose contact sheet (`qa/contact-sheet.png` surfaced in `rigQa`).
  - Live WebGL2/Canvas2D stage rendering, hit-testing, and mode hot-switching are verified against `tests/fixtures/rig-packs/` via `scripts/smoke-rig-stage.js` and `tests/main/rig-stage-e2e.test.js`. Passing technical 7-gate Rig QA does not by itself claim `production-art-ready`; human visual inspection of the 3×2 contact sheet remains required before art-quality approval.
- **Optional external `psd2live` export bridge (`psd2live-exporter`)**:
  - Added on Wave 16 branch `wave16/psd2live-export-plugin-and-release` under `examples/plugins/psd2live-exporter/` as a process-isolated optional GPL-3.0 export plugin bridging an external `psd2live` CLI for `.moc3`/`.cmo3` export. It executes strictly out-of-process and is never linked into OpenPet's MIT core.
