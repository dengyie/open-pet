# OpenPet Architecture

> Last updated: 2026-12-10
> Source baseline: `e14defcb` (`main`, 2026-12-12)

This page describes current runtime ownership. Use [`development-workflow.md`](./development-workflow.md) for commands and validation, [`testing-strategy.md`](./testing-strategy.md) for test coverage, and [`TODO.md`](./TODO.md) for open work. Historical migration plans are not current architecture specifications.

## Runtime Shape

```text
Electron pet renderer / Control Center
                |
                | typed preload IPC (native/window capabilities)
                | authenticated HTTP + SSE (management and long-running jobs)
                v
       Electron Shell <---- typed reverse channel ----> Backend sidecar
       apps/desktop/                                  services/backend/
          |                                                |
          | native services, PetService, secrets,          | routes, domains, Jobs,
          | pickers, process hosts                         | SQLite, events, MCP
          +------------------------------------------------+

Standalone browser client: apps/web-control/ -> configured Backend HTTP/SSE
Shared contracts/runtime: packages/contracts/ and packages/shared/runtime/
Embedded UI: apps/control-center/
```

The Backend sidecar is a separately forked child process managed by the desktop Shell. It exposes a loopback HTTP API with a session token, while the Shell keeps the child-process lifecycle and typed reverse channel under its control. The desktop Control Center obtains its current endpoint/session through the preload boundary. Web Control is a separate browser client and does not acquire native Shell capabilities.

## Ownership Boundaries

| Layer | Owns | Keep out of this layer |
| --- | --- | --- |
| `apps/desktop/` Shell | Electron lifecycle, windows, preloads, native helpers, `apps/desktop/src/services/pet-service.js` (`PetService`), secrets at rest, pickers, OS effects, sidecar lifecycle, bounded IPC | Backend route/domain logic duplicated in renderer code |
| `services/backend/` | HTTP routes, input validation, domains, durable Jobs and recovery, SQLite stores, SSE, plugin management, AI/Creator work, typed Shell bridge client | Native dialogs and host filesystem authority; desktop provider credentials remain Shell-owned |
| `apps/control-center/` | Embedded React/Vite configuration UI, HTTP/SSE client, job progress and user decisions | Canonical pet/job state, secrets, direct filesystem/native operations |
| `apps/web-control/` | Separate browser workflows against configured Backend APIs | Electron preload, native picker, local machine filesystem access |
| `packages/contracts/` | Runtime schemas and shared types for bridge, settings, Jobs, events, and API envelopes | Runtime side effects or domain ownership |
| `packages/shared/runtime/` | Headless modules shared across clients and runtime processes | Electron or browser globals without an adapter |

`apps/desktop/src/` remains active during the migration. Module location under `src/` does not imply that a service is obsolete.

## Important Flows

### Startup

`apps/desktop/main.js` assembles desktop services and the sidecar coordinator. The Shell starts `services/backend/index.js`, waits for a validated ready message, then supplies the authenticated loopback endpoint to the embedded Control Center. Startup, restart, and shutdown behavior is owned by the desktop sidecar coordinator.

### User configuration and Jobs

The Control Center sends validated HTTP requests to Backend routes. Routes delegate to domains; durable or slow work enters the Job queue and runner, persists through SQLite repositories, and publishes state changes through SSE. The UI observes Job terminal state and refreshes domain data from Backend APIs.

### Shell-owned work

When a Backend operation needs a native picker, host effect, pet mutation, or another Shell capability, it sends a typed reverse-channel request. The Shell validates the request and calls the owning service. Keep request DTOs bounded and path-free where the renderer or Backend does not need local paths.

### Pet state and assets

`PetService` is the single source of truth for pet speech, actions, and events. Backend Jobs may coordinate actions or asset operations, but native file access, picker selections, activation effects, and renderer animation refresh remain Shell-owned. Preserve `cat_anime/` material layout.

Pet Pack Schema v2 extends rendering across four `renderMode` targets (`sprite-atlas`, `live2d-open`, `skeleton-spine`, and `live2d-cubism`). Headless rig schemas, auto-rigging, Spine 3.8–4.2 `.json`/`.atlas` interop, community auto-detection, and deterministic 7-gate QA live under `packages/shared/runtime/rig/` (`rig-schema.cjs`, `auto-rigger.cjs`, `spine-importer.cjs`, `pet-pack-importers.cjs`, `rig-qa.cjs`, keeping the top-level shared-runtime shims intact). Desktop multi-mode stage dispatching and WebGL2/Canvas2D playback live under `apps/desktop/src/stage/` (`pet-stage-controller.js`, `open-rig-stage.js`, `live2d-cubism-stage.js`, `rig-evaluator.js`), supporting `warpGrid` FFD, `clippingMask`, `blendMode`, 5-vowel lip-sync, HitArea reactions, and dynamic BYO `live2dcubismcore.min.js` WebGL2 Track 2 playback. Proprietary Live2D Core (`live2dcubismcore.min.js`) is never bundled and may only be supplied by the user via Shell-validated BYO configuration. Headless Chromium WebGL2 multi-mode verification uses `tests/fixtures/rig-packs/`, `scripts/smoke-rig-stage.js`, and `tests/main/rig-stage-e2e.test.js`.

### Secrets and AI

Desktop provider credentials are persisted by the Shell. The local Backend child may receive an in-memory initialization copy for provider calls and sends persistence requests back through the Shell bridge. A resident host can also read or persist a separately managed protected provider-key file; keep that host-side store outside the repository and ordinary application data. Never put credentials in renderer state, API responses, logs, evidence archives, or ordinary plugin bridges.

### Extensions

Extension package inspection, permissions, lifecycle, logs, and long-running work span the Shell and Backend according to capability. Extensions receive declared, bounded host APIs; they do not receive arbitrary Node/Electron access or unrestricted filesystem grants. Windows command processes use the Windows Job Object runner. Do not generalize this guarantee to every platform or claim a complete sandbox for arbitrary local software.

External optional tooling follows strict process isolation: `tools/see-through-worker/` runs as a standalone FastAPI HTTP worker (RTX 3070 `low-vram-rtx-8gb` or Colab Pro+ `full` zero-tunnel relay) with worker bearer tokens stored in Shell `SecretService`; any optional GPL-3.0 `psd2live` export bridge (`examples/plugins/psd2live-exporter/` on Wave 16 branch `wave16/psd2live-export-plugin-and-release`) runs solely as an external process-isolated subprocess plugin for `.moc3`/`.cmo3` export and is never linked into OpenPet's MIT core.

### Local HTTP and MCP

Local HTTP and MCP are optional, loopback-only, and disabled by default. They do not replace the authenticated Backend API used by the Control Center.

## Repository Map

```text
apps/desktop/                 Electron Shell, IPC, native helpers, Sidecar coordinator
apps/control-center/          Embedded React/Vite Control Center
apps/web-control/             Separate browser client
services/backend/             HTTP, domains, Jobs, SQLite, SSE, Shell bridge
packages/contracts/           Shared Zod and TypeScript contracts
packages/shared/runtime/       Headless shared runtime modules
examples/plugins/             Bundled and sample extensions (incl. creator-studio, agent-awareness, im-gateway, and Wave 16 optional psd2live-exporter)
tools/see-through-worker/     Optional FastAPI GPU worker kit (RTX 3070 / Colab Pro+) for see-through-http layer decomposition
assets/pet-packs/             Built-in read-only pet packs
cat_anime/                     Legacy pet material; keep its structure intact
tests/                         Mirrored runtime, UI, tools, release, and docs tests
docs/                          Current guides plus preserved history/evidence
```

## Contract Snapshot

As of the source baseline above, `npm run check:api-contract` reconciles 59 IPC constants, 139 registered REST routes, and 154 documented route rows. The same check validates 21 events, 8 topics, 17 Job kinds, and 6 Job statuses. `npm run check:channel-retirement` verifies current IPC registrations and retirement ledger consistency. Re-run the commands to obtain current counts; do not edit the numbers by hand in downstream summaries.

## Change Ownership

| Change | Start with |
| --- | --- |
| Electron lifecycle, windows, preload, native helpers | `apps/desktop/` and `tests/main/` or `tests/services/` |
| HTTP route, Backend domain, Job, SQLite, SSE, reverse bridge | `services/backend/` and `tests/backend/` |
| Embedded UI behavior | `apps/control-center/` and `tests/control-center/` |
| Browser-only control workflow | `apps/web-control/` and `tests/web-control/` |
| Bridge/API shape | `packages/contracts/`, `docs/refactor/03-api-contract.md`, then `npm run build:contracts` and `npm run check:api-contract` |
| IPC retirement | `docs/refactor/15-channel-retirement.md` and `npm run check:channel-retirement` |
| Extension security or lifecycle | Shell plugin services, Backend plugin domain, `docs/plugin-ecosystem-rules.md`, and plugin tests |

For contributor setup and the risk-based test grade, follow [`development-workflow.md`](./development-workflow.md) and [`testing-strategy.md`](./testing-strategy.md).
