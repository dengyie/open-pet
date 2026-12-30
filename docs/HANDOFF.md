# OpenPet Handoff

> Last updated: 2026-12-12
> Reviewed runtime baseline: `e14defcb` (`main`, 2026-12-12); current source/tooling baseline: `e14defcb` before the documentation merge

This page records the latest reviewed repository baseline. It is not a deployment receipt. The active work queue is [`TODO.md`](./TODO.md); exact platform observations live in [`release-evidence/README.md`](./release-evidence/README.md).

## Current State

- OpenPet is a multi-process Electron desktop platform: Shell/native capabilities in `apps/desktop/`, embedded Control Center in `apps/control-center/`, optional browser client in `apps/web-control/`, and long-running HTTP/Job domains in `services/backend/`.
- Waves 5–10 merged on 2026-12-08. They addressed review findings across plugin isolation, Shell/Backend lifecycle, Jobs/SSE/SQLite, AI and Creator boundaries, web clients, IPC retirement, module ownership, packaging, and Windows runtime evidence. The wave-specific reports and tests remain the detailed audit trail.
- Current contract reconciliation reports 56 IPC constants (52 retained and 4 migrated rows), 139 registered REST routes and 154 documented route rows, 21 events, 8 topics, 17 Job kinds, and 6 Job statuses. Recompute with `npm run build:contracts` followed by `npm run check:api-contract`; do not copy these numbers into unrelated status pages.
- `npm run check:channel-retirement` reports 56 current channels, 106 retired historical channels, 50 direct registrations, 6 event-only, 41 keep, 3 cutover, 12 blocked, and 0 dead.
- The latest archived Windows x64 unpacked runtime smoke is 11/14, with three picker-linked checks still pending or blocked. Four packaged runner archives are present; plugin cleanup evidence has 3/8 exit-confirmed checks and requires the remaining manual observations. See [`TODO.md`](./TODO.md).
- The packaged runtime smoke CLI now creates an isolated temporary `OPENPET_USER_DATA_DIR` per run and preserves caller-owned profiles. The latest macOS arm64 packaged session [`2026-12-11T22-16-50-373Z-darwin-arm64`](./release-evidence/packaged-runtime/2026-12-11T22-16-50-373Z-darwin-arm64/) ran against `e14defcb` and recorded 11/14 automated checks with local ad-hoc signature integrity `Valid`; the three picker-linked checks remain pending.
- The packaged runtime runner now distinguishes spawn errors and early child exits from evidence timeouts, drains child output before saving bounded startup transcripts, and redacts known credentials and local paths. Transcript files are diagnostic-only and cannot promote a runtime report to passing; details are in [`release-checklist.md`](./release-checklist.md).
- Runtime and picker report CLIs accept an explicit target architecture and declared source branch/commit. Current runbooks require `--require-source-identity`; legacy reports remain readable without that flag. Runtime/picker pairing checks matching commit declarations, and failed picker updates leave the original report untouched. Current packets target `e14defcb` through the [evidence index](./release-evidence/README.md); macOS has real automated runtime evidence, while Windows and all native picker checks remain pending. Source declarations still require a matching artifact build record.
- The Windows 11/14 session records `NotSigned` for the unpacked artifact and is bound to the preceding `df2e13f6` baseline. It does not establish SmartScreen reputation, publisher trust, or current-source release readiness. The current Windows packet is pending until the target machine rebuilds `e14defcb`.
- Creator retry-action, retry-identity, and accept-identity now preserve cancellation through the dashboard HTTP request, Shell workflow, Creator bridge, and plugin command runner; focused regressions verify command termination and no post-cancel success mutation. Resident-host session authentication now uses a Shell-owned SecretService credential, coordinator injection, and the connector's Bearer handshake. Focused regressions cover accepted and rejected credentials; a fresh packaged Desktop attach acceptance is still open in [`TODO.md`](./TODO.md). Use the [current pending macOS attach packet](./release-evidence/resident-desktop-attach/2026-12-11T17-26-11Z-darwin-arm64-current-main-pending/) and the [resident attach acceptance plan](./superpowers/plans/2026-12-12-resident-desktop-attach-acceptance.md) to record the authenticated API call, Shell reverse-channel observation, session end, and non-disclosure review. This evidence gap is not covered by archived host-ready or packaged-runner results.
- OpenPet 2.0 Dual-Track Live2D & 2D Skeleton/Spine Program (Waves 13–22; program notes updated 2026-12-30):
  - **Wave 13** (merged PR #189 -> `main@265d8da`): Pet Pack Schema v2 (`sprite-atlas`, `live2d-open`, `skeleton-spine`, `live2d-cubism`), MIT `openpet-rig-v1`, Spine 3.8–4.2 importer, single-image multi-backend decomposition (`psd-import`/`see-through-http`/`api-multiscale`/`fixture`), 7-gate rig QA, and desktop `PetStageController`. Local gate: 4,759 passed / 0 failed / 34 skipped, Control Center 96/96, Web Control 6/6; 3-OS CI passed.
  - **Wave 14** (merged PR #190 -> `main@6a3ddbd`): Wired `creationMode` + `decomposeBackend` + `rigQa` across `@openpet/contracts`, Backend Creator, Creator Studio plugin, Control Center & Web Control UI; upgraded `warpGrid` FFD / `clippingMask` / `blendMode` / 5-vowel lip-sync / HitArea reactions and full Track 2 dynamic BYO `live2dcubismcore.min.js` WebGL2 runtime. Local gate: 4,808 tests (4,774 passed / 0 failed / 34 skipped), Control Center 99/99, Web Control 7/7; 3-OS CI passed.
  - **Wave 15** (merged PR #191 -> `main@99e348005a5b27f1c13a5f5c4bde16cdde75494a`): Added `tools/see-through-worker/` (FastAPI + RTX 3070/Colab Pro+ worker kit), `tests/fixtures/rig-packs/`, `scripts/smoke-rig-stage.js`, and `tests/main/rig-stage-e2e.test.js` (real headless Chromium WebGL2 multi-mode rendering & hit-testing with zero page/console errors). Local gate: 4,814 tests (4,780 passed / 0 failed / 34 skipped), Control Center 99/99, Web Control 7/7; 3-OS CI passed.
  - **Wave 16** (merged [PR #192](https://github.com/dengyie/open-pet/pull/192) -> `main@859ef326` + hotfix [PR #193](https://github.com/dengyie/open-pet/pull/193) -> `main@c2a995d6`): Added process-isolated optional GPL-3.0 `psd2live` export bridge plugin (`examples/plugins/psd2live-exporter/`) for `.moc3`/`.cmo3` export, synced canonical OpenPet 2.0 documentation, and fixed 3 real Electron WebGL2 / `spine-json` `rigData` / `UNPACK_FLIP_Y_WEBGL` bugs verified across 6 real Windows Electron 42.4.0 scenarios.
  - **Wave 17** (merged [PR #194](https://github.com/dengyie/open-pet/pull/194) -> `main@069abb5`): Added first-class real Electron Live2D E2E smoke runner (`scripts/smoke-electron-live2d.js`, `tests/scripts/smoke-electron-live2d.test.js`, `npm run smoke:electron-live2d`), Live2D visual/physics fidelity improvements, and artist PSD-to-rig workflow enhancements.
  - **Wave 18** (merged PR #195 -> `main@efbc1d9`): Adds Cubism `.cdi3.json` DisplayInfo, 2D pendulum `.physics3.json`, `.pose3.json` part crossfades, cubic Bezier / `InverseStepped` / `Target: Model` motion evaluation, `motionGroup`/`motionIndex` dispatch, right-click expression menu (`PET_MENU_COMMAND`), stage parameter overrides & inspector (`setParameterOverride`/`getInspectorState`), Control Center `<Live2dRigPreviewCard />` Live2D Studio Workbench (enriched capability chips, expression chips, motion groups, interactive gaze crosshair pad + reset), and expanded CCW WebGL + Electron/Playwright smoke checks (`npm run smoke:electron-live2d`, `npm run test:control-center`).
  - **Wave 19** (merged PR #196 -> `main@33e22af`): Added anatomical auto-rigging & Spine/QA improvements, directional facing (`-1`/`+1`) with mirrored `hitTest` and WebGL2 left-turn `gl.frontFace(gl.CW)` culling fix for single-sided drawables, drag-dangle + landing squash-stretch spring, head-petting gesture, autonomous `autonomousMicroLife` saccades/twitches, zero-new-IPC `IPC.PET_PLAY_ACTION` live preview dispatch, Control Center `<Live2dRigPreviewCard />` Live Motion & Physics Workbench (`在桌宠播放`, `朝左`/`朝右`, `轻晃`, `落地弹跳`, runtime toggles, expression & 80ms throttled gaze sync), and expanded Electron/Playwright E2E coverage. Verified via `smoke:electron-live2d`, Control Center 102/102, Web Control 7/7, `test:core` 3,432 pass / 32 OS skips, `test:backend` 605 pass / 1 skip, `test:tools` 767 pass / 1 skip; 3-OS CI passed.
  - **Wave 20** (merged PR #197 -> `main@771cdb0`): Added adaptive joint/pendulum mesh subdivision & multi-bone `physics[].boneIds`, Spine bind-pose & runtime parity (`curveHandles` cubic Bezier 4/8-float & Spine 4.x absolute, bone `shear`, `partOpacity`, `drawOrder`, `deform`, `events`), `dizzy` spiral & drag-shake detection, grounded 3-phase ballistic jump curve & walk acceleration ramp + turn whip, directional click poke recoil, WebGL2/Canvas2D `debugOverlay` skeleton/HitArea visualization, 10-gate rig QA (`facing-mirror-symmetry`, `curve-transition-smoothness`, `secondary-motion-response`), Control Center `<Live2dRigPreviewCard />` live parameter override sliders (`ParamAngleX/Y/Z`, `ParamMouthOpenY`, `ParamCheek`) + `抚摸`/`摇晕`/`散步测试`/`骨架/热区` workbench controls, and expanded Electron/Playwright E2E coverage.
  - **Wave 21** (merged PR #198 -> `main@8099cbf`): Extended `packages/shared/runtime/rig/` (`animations[].layer`, `boneMask`/`paramMask`, `physics[].segments`/`windScale`, alpha-bbox contour fitting, 12-gate QA), added simultaneous `overlayAction` blending, live `physicsTuning`, `posture`/`edgeSide`/`moodEnergy`, `computeThrowGlideStep` throw-glide, path-redacted `PetPackRigSummary.qaSummary`, and `<Live2dRigPreviewCard />` posture/overlay/physics/QA diagnostics workbench.
  - **Wave 22** (merged PR #199 -> `main@b55d4c3` + deep-review hardening follow-up): Track 22A adds 2D bilinear Keyform deformers, `invertedMask`, `multiplyColor`/`screenColor`, parameter-driven `opacity`/`zIndexOffset`, expression colors, nested community pack detection (`maxDepth: 3`, `motionFadeMap`, `hitAreaMotionMap`, hardened against `__MACOSX`/dotfiles/symlinks), and **14-gate Rig QA** (`keyform-2d-continuity`, `viseme-lip-sync-articulation`); Track 22B upgrades `RigEvaluator`, `OpenRigStage`, `Live2DCubismStage`, and `PetStageController` with Zero-GC `grid2DCache`/`partDeltaScratch`/`renderOrderScratch`/`scratchVerts`/TypedArray reuse, WebGL2 `u_multiplyColor`/`u_screenColor` + stencil `NOTEQUAL` / Canvas2D `evenodd` + alpha-multiply culling, Cubism 5-channel breath harmonics, `motionFadeMap`/`FadeInTime` merge, `hitTest().matchedMotionGroup`, O(1) `playVisemeTimeline` with smooth decay, and inspector `parameters`; Track 22C adds `live2d-speech-visemes.js`, non-sprite gated `IPC.PET_SAY` forwarding, `desktop-gaze-tracker.js` (hover reset + macOS `activate` restart), `speechTest` contract/sanitization (`null` clear + text+level viseme routing), and `WeakMap`-cached default `rig-provider-bridge.cjs`; Track 22D adds `<Live2dRigPreviewCard />` `rig-toggle-look-at` (preserved on play-live), 4 diagonal gaze corner buttons, and `rig-lipsync-studio`, and expands `smoke-electron-live2d.js` + unit/Playwright tests. Verified (PR #199 3-OS CI passed; hardening re-verified): `test:core` 3,466 pass / 0 fail / 32 OS skips, `test:backend` 605 pass / 0 fail / 1 skip, `test:tools` 769 pass / 0 fail / 1 skip, Control Center Playwright 105/105 (9/9 `live2d-spine-ui.spec.js`), Web Control 7/7, `smoke:electron-live2d` Electron 42.4.0 PASS (`mocReleased: 2/2`, `errors: []`).
- New and migrated Service settings leave the remote SSH alias empty. Remote mode requires an operator-supplied validated live alias in Service settings; the retired `gz-cvm` value is converted to empty during settings hydration and save. See [`deployment/openpet-mesh-backend.md`](./deployment/openpet-mesh-backend.md) and the [alias migration plan](./superpowers/plans/2026-12-11-remote-backend-default-alias-migration.md).

## Architecture Boundaries

- `apps/desktop/main.js` and `apps/desktop/src/services/bootstrap/` assemble Electron lifecycle, windows, native services, IPC, and the sidecar coordinator. The canonical pet-state owner is `apps/desktop/src/services/pet-service.js`.
- `apps/desktop/src/sidecar/` owns Backend process lifecycle, readiness, session delivery, and reverse-channel handling.
- `services/backend/index.js` composes HTTP routes, domain services, SQLite stores, Job queue/runner/recovery, SSE, and the Shell bridge.
- `packages/contracts/` owns cross-process Zod/TypeScript contracts; `packages/shared/runtime/` holds platform-independent modules shared across runtime clients, including `packages/shared/runtime/rig/` (MIT `openpet-rig-v1` schema, Spine 3.8–4.2 importer, auto-rigger, 14-gate QA, and community pack importers).
- `apps/desktop/src/stage/` owns multi-mode desktop pet rendering dispatch (`PetStageController` across `sprite-atlas`, `live2d-open`, `skeleton-spine`, and BYO `live2d-cubism`). Proprietary `live2dcubismcore.min.js` is never bundled and is only user-supplied via Shell-validated BYO configuration.
- `tools/see-through-worker/` provides the optional HTTP FastAPI GPU worker kit (RTX 3070 low-VRAM / Colab Pro+ zero-tunnel relay) for `see-through-http` layer decomposition; worker tokens stay in Shell `SecretService`.
- Any optional GPL-3.0 `psd2live` export bridge (`examples/plugins/psd2live-exporter/`, merged PR #192 -> `main@859ef326`) remains strictly external and process-isolated as an optional export plugin, never linked into OpenPet's MIT runtime.
- `apps/control-center/` is the embedded React/Vite client. `apps/web-control/` is a separate browser client; it does not replace the Electron Shell for native operations.
- Shell remains authoritative for pet runtime state, native dialogs/assets, host effects, and desktop credential persistence. A resident host may separately read or persist provider keys in its protected host-side key file; its Backend child receives an in-memory copy for provider calls. Neither credential store may expose keys to renderer state, API responses, logs, evidence, or ordinary plugin bridges.
- Extension APIs are permission-limited. Windows command processes use the Windows Job Object runner; do not claim unrestricted sandboxing or identical process containment on every platform.

## Active Constraints

- Keep `PetService` as the single source of truth for pet state and action/event flows.
- Keep `cat_anime/` material structure intact.
- Keep user-facing configuration in Control Center.
- Keep local HTTP and MCP loopback-only and disabled by default.
- Preserve Shell ownership for native pickers, system integration, secret storage, and other host-only effects.
- Keep video direct-use technical acceptance distinct from image-generation visual quality review; consult [`pet-character-generation.md`](./pet-character-generation.md) for the current contract.
- Treat old migration task cards, deployment snapshots, budgets, and generated-art trials as historical unless `TODO.md` explicitly links them.

## High-Signal Commands

```bash
npm start
npm run dev:control-center
npm run dev:web-control
npm run test:core
npm run test:backend
npm run test:tools
npm run test:control-center
npm run test:web-control
npm run test:resilience
npm run test:all
npm run check:syntax
npm run build:contracts
npm run check:api-contract
npm run check:channel-retirement
npm run check:docs-drift
npm run smoke:electron-live2d
```

## Reading Order

1. [`README.md`](../README.md)
2. [`TODO.md`](./TODO.md)
3. [`development-workflow.md`](./development-workflow.md)
4. [`jishuwendang.md`](./jishuwendang.md)
5. [`testing-strategy.md`](./testing-strategy.md)
