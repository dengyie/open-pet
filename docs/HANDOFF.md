# OpenPet Handoff

> Last updated: 2026-12-12
> Reviewed runtime baseline: `e14defcb` (`main`, 2026-12-12); current source/tooling baseline: `e14defcb` before the documentation merge

This page records the latest reviewed repository baseline. It is not a deployment receipt. The active work queue is [`TODO.md`](./TODO.md); exact platform observations live in [`release-evidence/README.md`](./release-evidence/README.md).

## Current State

- OpenPet is a multi-process Electron desktop platform: Shell/native capabilities in `apps/desktop/`, embedded Control Center in `apps/control-center/`, optional browser client in `apps/web-control/`, and long-running HTTP/Job domains in `services/backend/`.
- Waves 5–10 merged on 2026-12-08. They addressed review findings across plugin isolation, Shell/Backend lifecycle, Jobs/SSE/SQLite, AI and Creator boundaries, web clients, IPC retirement, module ownership, packaging, and Windows runtime evidence. The wave-specific reports and tests remain the detailed audit trail.
- Current contract reconciliation reports 59 IPC constants (52 retained and 7 migrated rows), 139 registered REST routes and 154 documented route rows, 21 events, 8 topics, 17 Job kinds, and 6 Job statuses. Recompute with `npm run build:contracts` followed by `npm run check:api-contract`; do not copy these numbers into unrelated status pages.
- `npm run check:channel-retirement` reports 59 current channels, 103 retired historical channels, 53 direct registrations, 6 event-only, 41 keep, 6 cutover, 12 blocked, and 0 dead.
- The latest archived Windows x64 unpacked runtime smoke is 11/14, with three picker-linked checks still pending or blocked. Four packaged runner archives are present; plugin cleanup evidence has 3/8 exit-confirmed checks and requires the remaining manual observations. See [`TODO.md`](./TODO.md).
- The packaged runtime smoke CLI now creates an isolated temporary `OPENPET_USER_DATA_DIR` per run and preserves caller-owned profiles. The latest macOS arm64 packaged session [`2026-12-11T22-16-50-373Z-darwin-arm64`](./release-evidence/packaged-runtime/2026-12-11T22-16-50-373Z-darwin-arm64/) ran against `e14defcb` and recorded 11/14 automated checks with local ad-hoc signature integrity `Valid`; the three picker-linked checks remain pending.
- The packaged runtime runner now distinguishes spawn errors and early child exits from evidence timeouts, drains child output before saving bounded startup transcripts, and redacts known credentials and local paths. Transcript files are diagnostic-only and cannot promote a runtime report to passing; details are in [`release-checklist.md`](./release-checklist.md).
- Runtime and picker report CLIs accept an explicit target architecture and declared source branch/commit. Current runbooks require `--require-source-identity`; legacy reports remain readable without that flag. Runtime/picker pairing checks matching commit declarations, and failed picker updates leave the original report untouched. Current packets target `e14defcb` through the [evidence index](./release-evidence/README.md); macOS has real automated runtime evidence, while Windows and all native picker checks remain pending. Source declarations still require a matching artifact build record.
- The Windows 11/14 session records `NotSigned` for the unpacked artifact and is bound to the preceding `df2e13f6` baseline. It does not establish SmartScreen reputation, publisher trust, or current-source release readiness. The current Windows packet is pending until the target machine rebuilds `e14defcb`.
- Creator retry-action, retry-identity, and accept-identity now preserve cancellation through the dashboard HTTP request, Shell workflow, Creator bridge, and plugin command runner; focused regressions verify command termination and no post-cancel success mutation. Resident-host session authentication now uses a Shell-owned SecretService credential, coordinator injection, and the connector's Bearer handshake. Focused regressions cover accepted and rejected credentials; a fresh packaged Desktop attach acceptance is still open in [`TODO.md`](./TODO.md). Use the [current pending macOS attach packet](./release-evidence/resident-desktop-attach/2026-12-11T17-26-11Z-darwin-arm64-current-main-pending/) and the [resident attach acceptance plan](./superpowers/plans/2026-12-12-resident-desktop-attach-acceptance.md) to record the authenticated API call, Shell reverse-channel observation, session end, and non-disclosure review. This evidence gap is not covered by archived host-ready or packaged-runner results.
- New and migrated Service settings leave the remote SSH alias empty. Remote mode requires an operator-supplied validated live alias in Service settings; the retired `gz-cvm` value is converted to empty during settings hydration and save. See [`deployment/openpet-mesh-backend.md`](./deployment/openpet-mesh-backend.md) and the [alias migration plan](./superpowers/plans/2026-12-11-remote-backend-default-alias-migration.md).

## Architecture Boundaries

- `apps/desktop/main.js` and `apps/desktop/src/services/bootstrap/` assemble Electron lifecycle, windows, native services, IPC, and the sidecar coordinator. The canonical pet-state owner is `apps/desktop/src/services/pet-service.js`.
- `apps/desktop/src/sidecar/` owns Backend process lifecycle, readiness, session delivery, and reverse-channel handling.
- `services/backend/index.js` composes HTTP routes, domain services, SQLite stores, Job queue/runner/recovery, SSE, and the Shell bridge.
- `packages/contracts/` owns cross-process Zod/TypeScript contracts; `packages/shared/runtime/` holds platform-independent modules shared across runtime clients.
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
```

## Reading Order

1. [`README.md`](../README.md)
2. [`TODO.md`](./TODO.md)
3. [`development-workflow.md`](./development-workflow.md)
4. [`jishuwendang.md`](./jishuwendang.md)
5. [`testing-strategy.md`](./testing-strategy.md)
