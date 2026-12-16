# OpenPet Active Work Queue

> Last updated: 2026-12-12
> Reviewed runtime baseline: `e14defcb` on `main` (2026-12-12); source/tooling baseline: `e14defcb` before the documentation merge

This is the only active project queue. The December Wave 5–10 implementation milestones are merged; the remaining entries track unverified acceptance, conditional product evidence, or a separate default migration.

The execution sequence for the remaining work is [`long-term-development-plan.md`](./superpowers/plans/2026-12-12-long-term-development-plan.md). This plan is subordinate to this queue and does not create a second backlog.

## P1: OpenPet 2.0 Dual-Track Live2D & 2D Skeleton/Spine Program

Architecture roadmap: [`2026-12-15-live2d-skeleton-architecture.md`](./superpowers/plans/2026-12-15-live2d-skeleton-architecture.md); canonical dev spec: [`2026-12-15-openpet-2.0-live2d-skeleton-dev-spec.md`](./superpowers/specs/2026-12-15-openpet-2.0-live2d-skeleton-dev-spec.md) (subordinate to this queue; OpenPet 2.0 tracker synced 2026-12-16).

- [x] **Wave 13 (Phase 1 Vertical Foundation)**: Merged via PR #189 -> `main@265d8da`. Built Pet Pack Schema v2 (`sprite-atlas`, `live2d-open`, `skeleton-spine`, `live2d-cubism`), MIT `openpet-rig-v1`, Spine 3.8–4.2 importer, single-image multi-backend decomposition (`psd-import`/`see-through-http`/`api-multiscale`/`fixture`), 7-gate rig QA, and desktop `PetStageController`. Local gate: 4,759 passed / 0 failed / 34 skipped, Control Center 96/96, Web Control 6/6; 3-OS CI passed.
- [x] **Wave 14 (Full-Stack Integration & Track 2 Cubism Runtime)**: Merged via PR #190 -> `main@6a3ddbd`. Wired `creationMode` + `decomposeBackend` + `rigQa` across `@openpet/contracts`, Backend Creator, Creator Studio plugin, Control Center & Web Control UI; upgraded `warpGrid` FFD / `clippingMask` / `blendMode` / 5-vowel lip-sync / HitArea reactions and full Track 2 dynamic BYO `live2dcubismcore.min.js` WebGL2 runtime. Local gate: 4,808 tests (4,774 passed / 0 failed / 34 skipped), Control Center 99/99, Web Control 7/7; 3-OS CI passed.
- [x] **Wave 15 (`See-through` GPU Worker & Live Chromium Stage E2E)**: Merged via PR #191 -> `main@99e348005a5b27f1c13a5f5c4bde16cdde75494a`. Added `tools/see-through-worker/` (FastAPI + RTX 3070/Colab Pro+ worker kit), `tests/fixtures/rig-packs/`, `scripts/smoke-rig-stage.js`, and `tests/main/rig-stage-e2e.test.js` (real headless Chromium WebGL2 multi-mode rendering & hit-testing with zero page/console errors). Local gate: 4,814 tests (4,780 passed / 0 failed / 34 skipped), Control Center 99/99, Web Control 7/7; 3-OS CI passed.
- [x] **Wave 16 (External `psd2live` Export Plugin & Real Electron Stage Hotfix)**: Merged via [PR #192](https://github.com/dengyie/open-pet/pull/192) -> `main@859ef326` and hotfix [PR #193](https://github.com/dengyie/open-pet/pull/193) -> `main@c2a995d6`. Added process-isolated optional GPL-3.0 `psd2live` export bridge plugin (`examples/plugins/psd2live-exporter/`) for `.moc3`/`.cmo3` export, aligned canonical OpenPet 2.0 documentation, and landed 3 real Electron WebGL2 / `spine-json` `rigData` / `UNPACK_FLIP_Y_WEBGL` fixes verified across 6 real Windows Electron 42.4.0 scenarios.
- [ ] **Wave 17 (Live2D Fidelity, Artist PSD Workflow & First-Class Electron E2E Runner — Active branch `wave17/live2d-fidelity-artist-psd-and-electron-e2e`, pending PR/merge)**: Adds first-class real Electron Live2D smoke runner (`scripts/smoke-electron-live2d.js`, `tests/scripts/smoke-electron-live2d.test.js`, `npm run smoke:electron-live2d`) driving real `BrowserWindow` + `apps/desktop/index.html` + `preload.js` + `renderer.js` across 6 WebGL2 multi-mode transitions, alongside Live2D visual/physics fidelity and artist PSD-to-rig workflow enhancements.

## P1: Target-Platform Acceptance

- [ ] Close the fresh macOS arm64 packaged-runtime and picker acceptance. The packaged runtime session [`2026-12-11T22-16-50-373Z-darwin-arm64`](./release-evidence/packaged-runtime/2026-12-11T22-16-50-373Z-darwin-arm64/) against `e14defcb` records **11/14** automated checks and local signature integrity `Valid`; three picker-linked checks remain pending. The paired [picker packet](./release-evidence/desktop-picker/2026-12-12T-current-e14defcb-darwin-arm64/) has all nine native checks pending; complete them with real packaged-app interaction.
- [ ] Build and validate Windows x64 packaged runtime and native picker against `e14defcb`. The current source-bound [runtime](./release-evidence/packaged-runtime/2026-12-12T-current-e14defcb/win32-x64/) and [picker](./release-evidence/desktop-picker/2026-12-12T-current-e14defcb/win32-x64/) packets are pending. The older [`2026-12-11T21-00-31-523Z-win32-x64`](./release-evidence/packaged-runtime/2026-12-11T21-00-31-523Z-win32-x64/) session is 11/14 on `df2e13f6`, records `NotSigned`, and cannot close current-source acceptance.
- [ ] Rebuild the Windows packaged plugin-cleanup evidence against `e14defcb` and complete the five remaining manual observations for plugin-cleanup. The latest collected packet [`2026-12-12T-current-main-df2e13f6-win32-x64-packaged-plugin-cleanup`](./release-evidence/plugin-cleanup-evidence/2026-12-12T-current-main-df2e13f6-win32-x64-packaged-plugin-cleanup/) is 3/8 and is historical after the evidence-tool fixes.

These tasks validate only flows included in the demo. Self-managed signing proves artifact integrity, not notarization, Gatekeeper approval, SmartScreen reputation, or publisher trust. Paid certificates and notarization are out of scope. Start with [`release-checklist.md`](./release-checklist.md) and preserve the evidence trail described in [`release-evidence/README.md`](./release-evidence/README.md).

## P1: Runtime Integration Gaps

- [x] Make remote Desktop-to-resident-Backend session authentication executable. The Shell stores the resident host credential in SecretService, using Electron `safeStorage` when available and its reported 0600 plaintext fallback otherwise. The coordinator injects it into the SSH connector, which sends it only as the Bearer credential on `POST /__openpet/session`. Service settings accept a one-shot token input and expose only a configured/not-configured state. Focused regressions cover accepted credential forwarding, rejected credentials, credential save/clear, coordinator propagation, and secret non-echoing.
- [ ] Run a fresh packaged Desktop-to-resident-Backend attach acceptance against the `e14defcb` source baseline using the [resident-desktop-attach-acceptance-report contract](./superpowers/plans/2026-12-12-resident-desktop-attach-acceptance.md). The prior packet [`2026-12-11T17-26-11Z-darwin-arm64-current-main-pending`](./release-evidence/resident-desktop-attach/2026-12-11T17-26-11Z-darwin-arm64-current-main-pending/) is source-bound to an older baseline and must not be reused for current claims. This still requires the operator-supplied SSH alias, resident session credential, and credential non-disclosure review on the target machine.

Creator dashboard retries and Shell retry-action, retry-identity, and accept-identity now propagate client cancellation through the HTTP/service bridge, `runExclusively`, the Creator command bridge, and the plugin command runner. Focused regressions cover process termination and prevention of post-cancel success mutation; implementation and verification details are in the [Creator cancellation plan](./superpowers/plans/2026-12-10-creator-cancellation-propagation.md). Resident session authentication is implemented with focused accepted/rejected credential coverage; the separate packaged Desktop acceptance remains open above.

## P2: Conditional Product Evidence

- [ ] If the demo claims live Telegram, QQ, or WeCom behavior, run an authorized real-account smoke on a dedicated account and record the result. Existing protocol tests and read-only credential probes do not prove account-level delivery.
- [ ] If generated artwork is presented as production-ready, complete the corresponding human review and import/activation checks. Keep provider completion, technical frame/atlas validity, and visual acceptance as separate claims. Follow [`pet-character-generation.md`](./pet-character-generation.md) and retain evidence in the release-evidence area.

## Closed Engineering Work

Wave 5–10 implementation, IPC retirement, shared-runtime extraction, module decomposition, Windows x64 packaged runner coverage, plugin/ASAR fixes, and the retired `gz-cvm` alias migration are merged on the reviewed baseline. The migration now uses an empty alias for new or incomplete settings, converts the exact retired value during settings hydration and service save, and rejects remote mode until an operator supplies a validated live alias. Its implementation plan and focused regression evidence are recorded in [`remote Backend default alias migration`](./superpowers/plans/2026-12-11-remote-backend-default-alias-migration.md). Their implementation history is closed; only the separately listed acceptance and conditional items remain open. Add further items only when current source, test, or evidence review identifies a reproducible gap.

## Guardrails

- Keep `PetService` authoritative for pet state.
- Keep desktop secrets Shell-owned; keep resident-host secrets in a separately managed protected store. Neither path may expose credentials to renderer, API response, logs, evidence, or ordinary plugin data.
- Keep native picker and host effects in the Shell; the Backend must use typed reverse-channel requests.
- Keep local HTTP and MCP loopback-only and disabled by default.
- Keep extensions permission-limited and describe platform-specific process containment accurately.
- Do not modify the existing `cat_anime/` material layout.
