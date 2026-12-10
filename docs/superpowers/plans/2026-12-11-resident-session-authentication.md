# Resident Backend Session Authentication Implementation Record

> Implementation tasks are complete. The current packaged Desktop acceptance remains tracked in [`TODO.md`](../../TODO.md).

**Goal:** Let Desktop attach to a resident Backend using a Shell-owned host credential, with accepted and rejected handshake coverage.

**Architecture:** Store the credential under a dedicated ID in Shell SecretService. It uses Electron `safeStorage` where available and reports its existing 0600 plaintext fallback otherwise. Send it only in the one-shot Service save IPC payload and the SSH-forwarded session request; never persist it in settings or send it through Backend config, logs, or renderer status. Report only a `hasRemoteSessionSecret` boolean plus an enum connection status. Keep the retired `gz-cvm` default as a separately tracked P2 until a compatible default migration is reviewed.

**Tech Stack:** Electron main-process CommonJS, React/TypeScript Control Center, Node native test runner, resident Backend HTTP host.

## Global Constraints

- Keep desktop credentials Shell-owned and keep secrets out of settings, renderer status, logs, and ordinary plugin data.
- Keep remote host, child Backend, and reverse bridge bound to loopback and use the existing strict SSH forwarding.
- Preserve existing configured aliases while making new remote configuration explicitly choose an alias.
- Do not change `cat_anime/` material structure.
- Update the active queue, handoff, deployment guidance, and docs truth checks with verified implementation state.

---

### Task 1: Persist and forward the resident session credential (complete)

**Files:**
- Modify: `apps/desktop/src/sidecar/remote-backend.js`
- Modify: `apps/desktop/src/sidecar/runtime-coordinator.js`
- Modify: `apps/desktop/src/services/bootstrap/create-openpet-runtime.js`
- Modify: `apps/desktop/src/services/secret-service.js`
- Modify: `apps/desktop/src/ipc/register-service-ipc.js`
- Modify: `apps/desktop/src/ipc/index.js`
- Modify: `packages/shared/runtime/adapters/plugins-catalog-service-adapters.cjs`
- Modify: `packages/shared/src/openpet-contracts.ts`
- Test: `tests/main/remote-backend.test.js`
- Test: `tests/main/sidecar-runtime-coordinator.test.js`
- Test: `tests/main/remote-service-ipc.test.js`
- Test: `tests/main/control-center-adapters.test.js`
- Test: `tests/services/secret-service.test.js`
- Test: `tests/backend/resident-session-authentication.test.js`

- [x] Add regression cases for Shell credential injection, reconnect on credential changes, clearing, non-echoing status, and stale setting cleanup.
- [x] Exercise accepted and rejected credentials through a real resident HTTP host listener and the coordinator/connector path.
- [x] Store the secret under a dedicated ID in `secretService`; forward it from the coordinator to `connectRemoteBackend` as the session Bearer credential.
- [x] Strip one-shot credential fields before settings normalization or remote `/service/config` forwarding; expose only `hasRemoteSessionSecret` in status.
- [x] Return a safe degraded connection snapshot when reconnect authentication fails so the cleared/updated credential state remains visible.
- [x] Run focused unit and integration suites.

### Task 2: Add a safe Service settings entry (complete)

**Files:**
- Modify: `apps/control-center/src/hooks/useServicePane.ts`
- Modify: `apps/control-center/src/panes/ServicePane.tsx`
- Modify: `apps/control-center/src/features/service/api.ts`
- Modify: `apps/control-center/src/api/demo-control-center-api.ts`
- Modify: `apps/control-center/src/lib/defaults.ts`
- Modify: `packages/shared/runtime/adapters/plugins-catalog-service-adapters.cjs`
- Modify: `packages/shared/src/openpet-contracts.ts`
- Modify: `apps/desktop/src/ipc/register-service-ipc.js`
- Test: `tests/control-center/service-cutover.test.js`
- Test: `tests/control-center/wave8-hooks-resilience.test.js`
- Test: `tests/control-center/sse-hooks.test.js`
- Test: `tests/main/control-center-adapters.test.js`
- Test: `tests/services/secret-service.test.js`
- Test: `tests/main/remote-service-ipc.test.js`

- [x] Cover credential entry, retry after save failure, clearing, and non-echoing HTTP payloads.
- [x] Keep the password input in local UI state, submit it only with the save call, clear it after success, and show only whether a credential is stored.
- [x] Show remote connection state without exposing raw failure text.
- [x] Keep the retired alias migration as a separate active P2; current defaults are not changed by this implementation.
- [x] Run targeted Control Center and settings/IPC tests.

### Task 3: Reconcile project documentation and run integration gates (complete)

**Files:**
- Modify: `docs/TODO.md`
- Modify: `docs/HANDOFF.md`
- Modify: `docs/project-context.json`
- Modify: `docs/deployment/openpet-mesh-backend.md`
- Modify: `services/backend/README.md`
- Test: `tests/docs/current-docs-authority.test.js`
- Test: `tests/control-center/sse-hooks.test.js`
- Modify: `scripts/check-docs-drift.js` if its current truth assertions require refresh

- [x] Replace the open source-gap claim with the implemented Shell-owned credential flow and retain packaged Desktop acceptance as a separate evidence item.
- [x] Document setup, coordinated rotation/clearing, fallback storage behavior, loopback/SSH boundaries, and that health alone is not attachment evidence.
- [x] Run focused docs tests, docs drift checks, and focused Backend/core suites.
- [x] Review the diff for secret leakage and confirm the active development branch.
