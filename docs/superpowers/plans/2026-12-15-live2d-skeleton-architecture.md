# OpenPet 2.0 Architecture Plan — Dual-Track Live2D & 2D Skeleton/Spine Core Pipeline

> Date: 2026-12-15
> Branch baseline: `main@74738215d5ac45d0f36f7c87c1cc34eba09324de`
> Canonical Engineering Spec: [`2026-12-15-openpet-2.0-live2d-skeleton-dev-spec.md`](../specs/2026-12-15-openpet-2.0-live2d-skeleton-dev-spec.md)
> Scope: Architecture contract and multi-wave execution roadmap for adding parametric 2D Live2D and 2D Skeleton/Spine dimensions alongside the existing video-to-sprite and image-sheet modes.

---

## 1. Strategic Architecture & Render Modes

OpenPet evolves from a single frame-sequence (`sprite-atlas`) pet model into a unified **multi-modal pet runtime + Creator factory** with four first-class `renderMode` targets defined in `pet.json` (`schemaVersion: 2`, while remaining 100% backward-compatible with `schemaVersion: 1`):

| `renderMode` | Primary Use Case | Assets & Format | License Boundary |
|---|---|---|---|
| `sprite-atlas` *(default v1)* | Existing frame-sheet & video-model pets (`Muse/Grok -> Video-to-Sprite`, legacy `cat_anime`) | Atlas/sprite PNGs + `frameWidth`/`frameHeight`/`frameCount` | MIT |
| `live2d-open` *(OpenPet core default)* | Quality-first AI-generated interactive Live2D-style desktop pets (gaze tracking, blinking, breath, hair/ear/tail spring physics, lip-sync, mood expressions) | `rig.json` (`openpet-rig-v1`) + semantic `layers/*.png` + `preview.png` | 100% MIT (zero proprietary SDK lock-in) |
| `skeleton-spine` | Full-body locomotion (walking, directional running, jumping, waving), IK limb control, bone+mesh deformation | `rig.json` (`openpet-rig-v1`) OR Spine 3.8–4.2 `.json` + `.atlas` + page PNGs imported cleanly into OpenRig | 100% MIT / Apache-2.0 compatible (no proprietary Esoteric runtime required) |
| `live2d-cubism` *(Track 2 community ecosystem)* | Importing standard community Live2D models (`.model3.json` + `.moc3` + textures/motions/expressions) | Standard Cubism 2.1–5 `.model3.json` + parameter/expression/motion maps | Host adapters are MIT; proprietary `live2dcubismcore.min.js` is user-supplied at runtime (`BYO Core`) and never bundled in OSS repo |

### Licensing Isolation Guarantees
1. **No proprietary SDK redistribution**: OpenPet never commits or redistributes `live2dcubismcore.min.js` or Esoteric `spine-runtimes` binaries/sources.
2. **MIT OpenRig Core (`openpet-rig-v1`)**: Both `live2d-open` and `skeleton-spine` target OpenPet's transparent JSON rig specification, deterministic headless QA rasterizer, and WebGL2/Canvas2D stage renderer.
3. **Spine JSON Interop**: `packages/shared/runtime/rig/spine-importer.cjs` imports standard Spine `.json` + `.atlas` (3.8–4.2) directly into `openpet-rig-v1` with a structured compatibility `interopReport`.
4. **External `.moc3` Export Plugin (Phase 3)**: Any GPL-3.0 converter (such as `psd2live` CLI/MCP) remains strictly external/process-isolated as an optional export plugin, never linked into OpenPet's MIT codebase.

---

## 2. Single-Image → Layer Decomposition → Auto-Rig Pipeline

Image quality and motion quality take priority over rigid hardware assumptions:

```text
User Portrait / Prompt
  ├── Video Mode (`sprite-atlas`): existing Muse/Grok Video-to-Sprite pipeline (120-frame native playback)
  └── Rig Mode (`live2d-rig` or `skeleton-spine`):
        │
        ▼ 1. Multi-Backend Semantic Layer Decomposition
        ├── see-through-http   : Local RTX / Colab A100/L4 See-Through worker (<=23 depth-ordered inpainted layers)
        ├── api-multiscale     : Cloud VLM landmark JSON + single-hop multi-scale part generation + cutout
        ├── hybrid-quality     : See-Through base layers + API expression/open-mouth/eye-state refinement
        ├── psd-import         : User layered PSD binary (8-bit RGBA raw/RLE) or PNG layer folder + `layers.json`
        └── fixture            : Offline stylized mascot layers for CI & deterministic QA verification
        │
        ▼ 2. Auto-Rigger (`packages/shared/runtime/rig/auto-rigger.cjs`)
        ├── live2d-open        : Subdivided ArtMesh + head turn/parallax warp deformers + eye/mouth deformers + pendulum physics + hitAreas + 8 expressions/actions
        └── skeleton-spine     : Anatomical 2D bone tree + inverse-distance LBS mesh weights + 2-bone IK constraints + locomotion & companion clips (idle/walk/run/jump/wave/thinking/working/waiting/failed/success)
        │
        ▼ 3. Deterministic Headless QA (`packages/shared/runtime/rig/rig-qa.cjs`)
        │   7 Automated Gates: schema-valid, mesh-integrity, alpha-coverage, motion-distinctness, physics-stability, ik-validity, hit-areas-valid
        │   Produces `qa/report.json` + multi-pose `qa/contact-sheet.png`
        ▼
      Hash-Bound OpenPet Pet Pack v2 (`pet.json`, `rig.json`, `layers/*.png`, `preview.png`)
```

---

## 3. Desktop Multi-Backend Stage Runtime (`apps/desktop/src/stage/`)

- **Pet Shell Invariants Preserved**: Window drag, edge clamping, walking movement, bubble/chat windows, custom cursor overlay, and `sprite-atlas` DOM rendering remain intact.
- **`PetStageController` Dispatch**:
  - `sprite-atlas`: Zero change to legacy DOM sprite engine.
  - `live2d-open` / `skeleton-spine`: `OpenRigStage` renders evaluated textured triangle meshes via WebGL2 (with automatic Canvas2D fallback), running smooth breathing, blink, gaze tracking (`setLookAt`), drag impulse physics (`setPhysicsImpulse`), lip-sync envelopes (`setLipSync`), agent presentation expressions (`setExpression`), and triangle-level hit-testing (`hitTest`).
  - `live2d-cubism`: `Live2DCubismStage` adapts `window.Live2DCubismCore` / optional user Core URL when present and surfaces actionable non-fatal guidance with `preview.png` fallback when proprietary Core is absent.

---

## 4. Multi-Wave Rollout Plan (Waves 13 → 23)

For exact schemas, licensing boundaries, API DTOs, GPU worker protocols, and non-overlapping subagent file ownership, follow [`2026-12-15-openpet-2.0-live2d-skeleton-dev-spec.md`](../specs/2026-12-15-openpet-2.0-live2d-skeleton-dev-spec.md).

- [x] **Wave 13 (Phase 1 Vertical Foundation — Merged PR #189 -> `main@265d8da`)**:
  - Pet Pack Schema v2 (`renderMode`, `model`, `rig` action validation) + community Live2D/Spine importer (`packages/shared/runtime/rig/pet-pack-importers.cjs`) + `ActionService` `file://` URL projection.
  - `openpet-rig-v1` schema, `rig-evaluator.js` (FK, 2-bone analytic IK, spring-damper physics, LBS + parameter deformers), Spine 3.8–4.2 `.atlas`/`.json` importer, `live2d-open` & `skeleton-spine` auto-riggers, software textured-triangle rasterizer & 7-gate QA.
  - Single-image multi-backend decomposition (`psd-import`, `see-through-http`, `api-multiscale`, `fixture`).
  - Desktop `PetStageController`, `OpenRigStage`, and `Live2DCubismStage` integration. Verified: 4,759 passed / 0 failed / 34 skipped, Control Center 96/96, Web Control 6/6; 3-OS CI passed.
- [x] **Wave 14 (Full-Stack Integration & Track 2 Cubism Runtime — Merged PR #190 -> `main@6a3ddbd`)**:
  - **14A (Rig & Plugin)**: Upgraded `openpet-rig-v1` (`warpGrid` FFD lattice, `clippingMask`, `blendMode`, 5-vowel mouth morphs, multi-segment physics), Spine weighted mesh/rotated atlas/skin import, and Creator Studio integration for rig modes.
  - **14B (Contracts & Backend)**: Threaded `creationMode` + `decomposeBackend` + `rigQa` across `@openpet/contracts`, Backend `creator` domain, `PetPacksViewState`, and Shell-owned BYO Cubism Core & `rigWorker` settings (token in `SecretService`).
  - **14C (Desktop Stage & Audio)**: Full Track 2 dynamic BYO `live2dcubismcore.min.js` WebGL2 `.moc3` playback (`physics3`/`motion3`/`exp3`/`HitAreas`), `OpenRigStage` clipping masks + `fadeInMs` crossfade + RMS audio lip-sync & HitArea reactions.
  - **14D (Control Center & Web UI)**: Multi-mode selector, Decomposition Backend selector, Rig QA 7-gate/contact-sheet review, Pet Pack v2 badges, BYO Cubism Core & GPU Worker configuration panel. Verified: 4,808 tests (4,774 passed / 0 failed / 34 skipped), Control Center 99/99, Web Control 7/7; 3-OS CI passed.
- [x] **Wave 15 (`See-through` GPU Worker Kit & Live Stage E2E — Merged PR #191 -> `main@99e348005a5b27f1c13a5f5c4bde16cdde75494a`)**:
  - **15A (`tools/see-through-worker/`)**: SIGGRAPH 2026 `See-through` FastAPI server, RTX 3070 8GB low-VRAM mode, Colab Pro+ A100/L4 outbound zero-tunnel worker kit, and mock HTTP end-to-end tests.
  - **15B (`scripts/smoke-rig-stage.js` & `tests/main/rig-stage-e2e.test.js`)**: Real headless Chromium WebGL2/Canvas2D multi-mode stage rendering, hit-testing, and fixture verification (`tests/fixtures/rig-packs/`) with zero page/console errors. Verified: 4,814 tests (4,780 passed / 0 failed / 34 skipped), Control Center 99/99, Web Control 7/7; 3-OS CI passed.
- [x] **Wave 16 (Optional External `psd2live` Export Plugin, Docs Sync & Real Electron Hotfix — Merged PR #192 -> `main@859ef326` + PR #193 -> `main@c2a995d6`)**:
  - **16A (`examples/plugins/psd2live-exporter/`)**: Process-isolated external GPL-3.0 `psd2live` CLI bridge for `.moc3`/`.cmo3` export (merged PR #192 -> `main@859ef326`).
  - **16B (Canonical Docs Sync)**: Synced `TODO.md`, `HANDOFF.md`, `jishuwendang.md`, `pet-character-generation.md`, `project-context.json`, and this architecture plan (merged PR #192 -> `main@859ef326`).
  - **Hotfix PR #193 (`main@c2a995d6`)**: Added `ActionService` `resolveSpineModelDetails` inline `rigData` conversion for `spine-json` packs, WebGL2 `renderPreview` in `Live2DCubismStage` when `2d` context is locked out, and `UNPACK_FLIP_Y_WEBGL = false` texture-orientation reset + `rigData` structural validation in `OpenRigStage`, verified across 6 real Windows Electron 42.4.0 scenarios.
- [x] **Wave 17 (Live2D Visual Fidelity, Artist PSD Workflow & First-Class Electron E2E — Merged PR #194 -> `main@069abb5`)**:
  - **First-Class Electron Live2D Smoke Runner (`scripts/smoke-electron-live2d.js`, `tests/scripts/smoke-electron-live2d.test.js`, `npm run smoke:electron-live2d`)**: Isolated temp-profile real Electron `BrowserWindow` smoke runner exercising `apps/desktop/index.html` + `preload.js` + `renderer.js` across `live2d-open-mascot` (HitArea click + `PET_SAY` lip-sync), `skeleton-spine-runner` (`jumping` switch), `community-spine-42` (`PetPackService` -> `ActionService` `rigData`), `community-live2d-cubism` (missing-Core WebGL2 preview fallback + BYO mock `live2dcubismcore.min.js` `file://` injection), and round-trip back to `live2d-open-mascot` + `legacy-cat`.
  - **Live2D Fidelity, Artist PSD & Canonical Docs Sync**: Landed Live2D visual/physics fidelity improvements, artist PSD-to-rig pipeline enhancements, and canonical tracker alignment.
- [x] **Wave 18 (Live2D Studio Depth & Control Center Workbench — Merged PR #195 -> `main@efbc1d9`)**:
  - **18A–18C (Desktop Stage, Importers, Menu & Contracts)**: Added Cubism `.cdi3.json` DisplayInfo, 2D pendulum `.physics3.json`, `.pose3.json` part crossfades, cubic Bezier (`1`) / `InverseStepped` (`3`) / `Target: Model` motion evaluation, `motionGroup`/`motionIndex` dispatch, enriched `PetPackRigSummary` fields, right-click expression menu (`PET_MENU_COMMAND`), and stage `setParameterOverride`/`getInspectorState` inspector APIs.
  - **18D (Control Center Studio Workbench, CCW Mock Core & Electron/Playwright E2E)**: Upgraded `<Live2dRigPreviewCard />` & `PetPacksSection.tsx` with enriched capability chips, interactive expression chip selector, motion group pills, and interactive 2D gaze crosshair preview pad + reset (`tests/control-center/live2d-spine-ui.spec.js`), fixed mock Cubism Core CCW triangle winding (`[0, 3, 2, 0, 2, 1]`) with mixed single/double-sided drawables (`scripts/smoke-rig-stage.js`, `scripts/smoke-electron-live2d.js`), and expanded Electron E2E verification (`npm run smoke:electron-live2d`, `tests/scripts/smoke-electron-live2d.test.js`).
- [x] **Wave 19 (Pet Construction & Live Motion Workbench — Merged PR #196 -> `main@33e22af`)**:
  - **19A (Anatomical Auto-Rigger, Rig QA & Spine Importer)**: Upgraded `packages/shared/runtime/rig/auto-rigger.cjs`, `rig-qa.cjs`, and `spine-importer.cjs` for anatomical bone proportions, limb/motion QA validation, and Spine import fidelity.
  - **19B (Stage Facing, WebGL2 Left-Turn Culling Fix, Drag/Landing Physics & Autonomous Micro-Life)**: Added directional `setFacing(-1/+1)` + mirrored `hitTest`, WebGL2 `gl.frontFace(gl.CW)` flip for single-sided Cubism drawables under negative `scaleX` in `Live2DCubismStage`, `setMotionState` drag-dangle / airborne / landing squash-stretch spring, head-petting gesture, and `autonomousMicroLife` idle ear/tail micro-twitches & eye saccades (`apps/desktop/src/stage/{rig-evaluator,open-rig-stage,live2d-cubism-stage,pet-stage-controller}.js`).
  - **19C (Zero-New-IPC Live Preview Bridge & Desktop Renderer Gestures)**: Extended existing `IPC.PET_PLAY_ACTION` / `PetActionPlaybackOptions` (`facing`, `lookAt`, `physicsImpulse`, `motionState`, `runtimeOptions`, supporting preview-only empty `actionId`) and wired drag-velocity / landing / head-petting gestures into `apps/desktop/renderer.js` (`packages/shared/src/openpet-contracts.ts`, `apps/desktop/control-center-preload.js`, `apps/desktop/src/ipc/register-pet-runtime-ipc.js`, `apps/desktop/src/services/pet-service.js`).
  - **19D (Control Center Live Motion Workbench & Electron/Playwright E2E)**: Wired `useActionsPane` -> `ActionsPane` -> `<Live2dRigPreviewCard />` + `demo-control-center-api.ts` Live Motion & Physics Workbench (`在桌宠播放`, `朝左`/`朝右`, `轻晃`, `落地弹跳`, runtime toggles, live expression sync, 80ms throttled gaze pad sync), expanded `scripts/smoke-electron-live2d.js` + `tests/scripts/smoke-electron-live2d.test.js`, and expanded `tests/control-center/live2d-spine-ui.spec.js`. Verified via `smoke:electron-live2d`, Control Center 102/102, Web Control 7/7, `test:core` 3,432 pass / 32 OS skips, `test:backend` 605 pass / 1 skip, `test:tools` 767 pass / 1 skip; 3-OS CI passed.
- [x] **Wave 20 (Pet Construction & Motion Realism — Merged PR #197 -> `main@771cdb0`)**:
  - **20A (Adaptive Mesh Subdivision, Spine Runtime Parity & 10-Gate Rig QA)**: Upgraded `packages/shared/runtime/rig/` (`rig-schema.cjs`, `auto-rigger.cjs`, `spine-importer.cjs`, `rig-qa.cjs`) with adaptive joint/pendulum mesh subdivision, multi-bone `physics[].boneIds`, Spine bind-pose & runtime parity (`curveHandles` cubic Bezier 4/8-float & Spine 4.x absolute, bone `shear`, `partOpacity`, `drawOrder`, `deform`, `events`), and 10-gate rig QA adding `facing-mirror-symmetry`, `curve-transition-smoothness`, and `secondary-motion-response`.
  - **20B (Motion Realism, Ballistic Jump, Directional Poke & `debugOverlay` Visualization)**: Upgraded `apps/desktop/src/stage/{rig-evaluator,open-rig-stage,live2d-cubism-stage,pet-stage-controller}.js` with `dizzy` spiral motion, grounded 3-phase ballistic jump curve, walk acceleration ramp + turn whip, directional click poke recoil, and WebGL2/Canvas2D `debugOverlay` skeleton/HitArea visualization.
  - **20C (Contracts, Drag-Shake Detection, Parameter Overrides & Motion Bridge)**: Threaded `parameterOverrides`, `resetOverrides`, `runtimeOptions.debugOverlay`, and `motionState` (`dizzy`, `petting`, `moving`, `velocityX`/`velocityY`) across `packages/shared/src/openpet-contracts.ts`, `apps/desktop/src/shared/pet-action-motion.js`, `apps/desktop/src/services/pet-service.js`, and `apps/desktop/renderer.js` (drag-shake `dizzy` detection + directional click poke).
  - **20D (Control Center Live Parameter Studio, Real Electron Smoke & Playwright E2E)**: Extended `<Live2dRigPreviewCard />` (`apps/control-center/src/panes/actions/Live2dRigPreviewCard.tsx`, `styles.css`) with `抚摸`/`摇晕`/`散步测试` motion actions, `骨架/热区` (`debugOverlay`) switch, and 5-slider 80ms-throttled **实时参数覆盖** studio (`ParamAngleX`, `ParamAngleY`, `ParamAngleZ`, `ParamMouthOpenY`, `ParamCheek`, `重置参数`); expanded `scripts/smoke-electron-live2d.js`, `tests/scripts/smoke-electron-live2d.test.js`, and `tests/control-center/live2d-spine-ui.spec.js`; synced canonical docs.
- [x] **Wave 21 (Pet Construction, Layered Motion & Physics Studio — Merged PR #198 -> `main@8099cbf`)**:
  - **21A (Layered Rig Schema, Alpha-Bbox Construction & 12-Gate QA)**: Extends `packages/shared/runtime/rig/` (`rig-schema.cjs` adding `animations[].layer` `base`/`overlay`/`additive`, `boneMask`/`paramMask`, and `physics[].segments`/`windScale`; `auto-rigger.cjs` alpha-bbox tight mesh contour fitting & layered/posture clips; `rig-qa.cjs` 12-gate QA adding `mesh-contour-efficiency` and `layered-blend-stability`) alongside `examples/plugins/creator-studio/lib/rig-pipeline/` (`decompose-backends.cjs`, `rig-creator-orchestrator.cjs`).
  - **21B (Layered Overlay Action Blending, Physics Tuning & Behavioral Postures)**: Upgrades `apps/desktop/src/stage/{rig-evaluator,open-rig-stage,live2d-cubism-stage,pet-stage-controller}.js` and `apps/desktop/src/shared/pet-action-motion.js` with simultaneous `overlayAction` (`override`/`additive`, `boneMask`/`paramMask`, fade-in/out & duration expiry), live `physicsTuning` (`stiffnessScale`, `dampingScale`, `gravityScale`, `windStrength`, `reset`), `posture` (`standing`/`sitting`/`sleeping`/`peeking`), `edgeSide` & `moodEnergy` physics modulation, and `computeThrowGlideStep` throw-glide kinematics.
  - **21C (Contracts, QA Summary Projection & Renderer Gesture Loop)**: Extends `PetActionPlaybackOptions` (`overlayAction`, `clearOverlayAction`, `physicsTuning`, `motionState.posture`/`edgeSide`/`moodEnergy`) and `PetPackRigSummary.qaSummary` in `packages/shared/src/openpet-contracts.ts`, adds sanitization & path-redacted `qaSummary` projection (`apps/desktop/src/services/pet-service.js`, `apps/desktop/src/services/pet-pack/pack-validation.js`, `packages/shared/runtime/adapters/actions-pet-packs-adapters.cjs`), and wires fast throw-glide, edge peeking, walking `nod` speech overlay, idle `curious`/`sleepy` posture timers, and `moodEnergy` tracking in `apps/desktop/renderer.js`.
  - **21D (Control Center Physics & Posture Workbench, Electron Smoke, Playwright & Docs)**: Upgrades `<Live2dRigPreviewCard />` (`apps/control-center/src/panes/actions/Live2dRigPreviewCard.tsx`, `styles.css`) with **姿态预设** (`站立`/`坐姿`/`探头`/`打盹`), **叠加动作层** (`叠加挥手`/`叠加点头`/`清除叠加`), 80ms-throttled **物理弹性调校** sliders (`刚度`/`阻尼`/`微风`, `重置物理`), and collapsible **Rig QA 诊断** (`rig-qa-diagnostics` + `rig-qa-gate-list`); expands `scripts/smoke-electron-live2d.js`, `tests/scripts/smoke-electron-live2d.test.js`, and `tests/control-center/live2d-spine-ui.spec.js`; syncs canonical docs (`TODO.md`, `HANDOFF.md`, `project-context.json`, and this architecture plan).
- [x] **Wave 22 (Live2D Deep Pipeline — Merged PR #199 -> `main@b55d4c3` + hardening PR #200 -> `main@4019f96`)**:
  - **22A (2D Keyforms, Masking, Colors, Nested Importer & 14-Gate QA)**: Added 2D bilinear Keyform deformers, `invertedMask`, `multiplyColor`/`screenColor`, parameter-driven `opacity`/`zIndexOffset`, expression colors, nested community importer (`maxDepth: 3`, `motionFadeMap`, `hitAreaMotionMap`), `pet-pack-schema.cjs` descriptor preservation, and 14-gate Rig QA (`keyform-2d-continuity`, `viseme-lip-sync-articulation`).
  - **22B (Zero-GC Stages, Stencil/Color Shaders, Cubism Breath & Visemes)**: Upgraded `RigEvaluator` (bilinear 2D deformers, color crossfade, dynamic z-sorting), `OpenRigStage` (`u_multiplyColor`/`u_screenColor`, stencil `NOTEQUAL` + Canvas2D `evenodd`, WeakMap TypedArray cache, `playVisemeTimeline`/`clearVisemeTimeline`, inspector `parameters`), `Live2DCubismStage` (Zero-GC `scratchVerts` + WeakMap cache, `motionFadeMap`/`FadeInTime` crossfades, Cubism 5-channel breath harmonics preserving sigh boost, `hitTest().matchedMotionGroup`, `playVisemeTimeline`, inspector `parameters`), and `PetStageController` forwarding.
  - **22C (Speech Visemes, Non-Sprite `IPC.PET_SAY` Gate, Desktop Gaze & Creator Bridge)**: Added `apps/desktop/src/shared/live2d-speech-visemes.js`, non-sprite gated `IPC.PET_SAY` forwarding in `apps/desktop/src/ipc/index.js`, `apps/desktop/src/services/desktop-gaze-tracker.js` wired into `create-openpet-runtime.js` & `runtime-lifecycle.js`, `speechTest` contract/sanitization (`openpet-contracts.ts`, `pet-service.js`, `renderer.js`), and default `examples/plugins/creator-studio/lib/rig-pipeline/rig-provider-bridge.cjs` wired into `backend-runner.js` for `api-multiscale`/`hybrid-quality`.
  - **22D (Control Center Workbench UI, Real Electron Smoke & Full Verification)**: Added independent `rig-toggle-look-at`, 4 diagonal gaze corner buttons, and `rig-lipsync-studio` in `<Live2dRigPreviewCard />`, expanded `scripts/smoke-electron-live2d.js`, and verified across `test:core` (3,463 pass / 0 fail / 32 OS skips), `test:backend` (605 pass / 0 fail / 1 skip), `test:tools` (769 pass / 0 fail / 1 skip), Control Center Playwright (105/105, 9/9 `live2d-spine-ui.spec.js`), Web Control (7/7), `smoke:electron-live2d` (Electron 42.4.0 PASS, `mocReleased: 2/2`, `errors: []`), `check:channel-retirement` (`current=56 dead=0`), `check:preload-size` (`6844/10240 B`), `check:api-contract` (10/10, `159/144`), `check:node`, and `typecheck`.
- [x] **Wave 23 (Live2D Camera Framing, Pose Switching, Rig Summary Parity & 16-Gate QA — Merged PR #201 -> `main@b7a97cc`)**:
  - **23A (`poseGroups` Schema, Auto-Rigger Variant Grouping & 16-Gate QA)**: Added optional `poseGroups` validation (`rig-schema.cjs`), `poseGroup` auto-grouping (`auto-rigger.cjs`), and 16-gate Rig QA (`part-opacity-and-pose-switching`, `camera-framing-bounds-integrity`).
  - **23B (Dual-Stage Camera Framing, Pose Crossfade, Part Opacity, Expression Intensity & Remote HitArea)**: Upgraded `RigEvaluator`, `OpenRigStage` (`u_camera`, Canvas2D transform, inverse `hitTest`), `Live2DCubismStage` (camera-aware `resolveModelFrameTransform`, non-fighting `poseRuntime.setActivePart`, `partOpacityOverrides`, `expressionIntensity`, `triggerHitArea`), and `PetStageController` forwarding.
  - **23C (Contracts, Rig Summary Parity Fix, Sanitization & Renderer Wiring)**: Extended `PetPackRigSummary` and `PetActionPlaybackOptions`, fixed `actions-pet-packs-adapters.cjs` to retain all 9 previously dropped `PetPackRigSummary` fields plus path-redacted `poseGroups`/`hitAreas`/`parameters`, added `pet-service.js` sanitization, and wired `apps/desktop/renderer.js` `onPetAction` (0 new IPC / 0 new HTTP routes).
  - **23D (Control Center Workbench, Electron Smoke & Regression Suites)**: Added `rig-camera-studio`, `rig-expression-intensity-slider`, `rig-pose-groups`, `rig-hitarea-studio`, and `rig-custom-params` (with pack-switch resets) in `<Live2dRigPreviewCard />`, extended `scripts/smoke-electron-live2d.js`, and verified across `test:core` (3,470 pass / 0 fail / 32 OS skips), `test:backend` (605 pass / 0 fail / 1 skip), `test:tools` (769 pass / 0 fail / 1 skip), `live2d-spine-ui.spec.js` (10/10), Web Control (7/7), and `smoke:electron-live2d` (Electron 42.4.0 PASS, `mocReleased: 2/2`, `errors: []`).
- [x] **Wave 24 (Per-Pack Presets, Auto-Frame Camera, Spectral 5-Vowel Lip-Sync, UserData & Spine RGB Tinting)**:
  - **24A–24B (Shared Presets, Spectral Analyzer, Spine RGB, Auto-Frame, UserData & Motion Sound)**: Added `packages/shared/runtime/rig/live2d-presets.cjs`, `classifySpectralVowel`/`createAudioLipSyncAnalyzer` in `live2d-speech-visemes.js`, Spine RGB `multiplyColor` (`interopReport.importedTintedSlots`), `userDataUrl`/`motionSoundUrls`/`stagePreset`/`hasUserData`/`userDataCount`, `autoFrameCamera('full'|'portrait')` across both stages, `.userdata3.json` loading (`drawableUserData`) & `motion-sound` events, and `PetStageController` forwarding + `stagePreset` hydration.
  - **24C–24D (Settings Path, Contracts, Renderer Spectral Wiring & Control Center Workbench)**: Added lockstep `"live2d.packPresets"` to `@openpet/contracts` & `settings-sidecar-bridge.js`, backend validation with `null` deletion semantics, `Live2dStagePreset`/`camera.autoFrame` contracts & sanitization, renderer `audioBins`/`pcm` lip-sync + `autoFrame` routing (0 new IPC / 0 new HTTP routes), `rig-camera-auto-full`/`rig-camera-auto-portrait`/`rig-preset-bar` with dirty-guarded hydration in `<Live2dRigPreviewCard />`, `useActionsPane` 409-retry persistence, expanded `smoke-electron-live2d.js`, and unit/Playwright coverage.
