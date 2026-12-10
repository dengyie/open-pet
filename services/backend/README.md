# OpenPet Backend

This package is the long-running Backend sidecar used by the Electron Shell and, in resident deployments, by the remote host. This page covers the code boundary and startup contract. Current project status, deployment topology, and active work live in [`docs/README.md`](../../docs/README.md), [`docs/HANDOFF.md`](../../docs/HANDOFF.md), and [`docs/deployment/openpet-mesh-backend.md`](../../docs/deployment/openpet-mesh-backend.md).

## Runtime Boundary

- [`index.js`](./index.js) is the composition root for HTTP routes, domains, Jobs, SQLite, SSE, MCP, and the typed Shell bridge.
- [`host.js`](./host.js) manages a Backend child, session authentication, health checks, and the remote Shell bridge.
- Desktop lifecycle and remote SSH setup belong to [`apps/desktop/src/sidecar/`](../../apps/desktop/src/sidecar/) and the Shell bootstrap, not to this package.
- Cross-process payloads are defined in [`packages/contracts/`](../../packages/contracts/) and reconciled by [`docs/refactor/03-api-contract.md`](../../docs/refactor/03-api-contract.md).

## Startup Contract

The Backend is started by a host over an IPC channel; running `node index.js` directly is not a supported standalone mode. The host sends a validated `init` envelope, the Backend binds its loopback API, then returns `ready` with its API version, port, and session token. A successful `ready` proves the child is serving requests, but it does not prove that a remote Desktop client authenticated to a resident host.

For local development and regression coverage, use the repository scripts:

```bash
npm run test:backend
npm run check:api-contract
npm run check:docs-drift
```

API requests use `Authorization: Bearer <sessionToken>`, including health routes. See the current API ledger for route ownership and counts rather than copying a route snapshot into this README.

## Credentials and Resident Hosts

The Desktop Shell persists desktop provider credentials and can pass the Backend child an in-memory initialization copy. A resident host may separately read or persist a protected provider-key file managed by the deployment. Keep this host-side store outside the repository, logs, evidence, renderer, and ordinary extension bridge.

Resident host session authentication is a separate credential: the host requires `OPENPET_HOST_SESSION_TOKEN`, and a Desktop connector sends it as a Bearer token when creating a session. Desktop stores the value in Shell-owned SecretService and injects it into the connector without placing it in settings, renderer status, logs, or plugin payloads. SecretService uses Electron `safeStorage` when available and reports its 0600 plaintext fallback otherwise. Focused source regressions cover accepted and rejected credentials; a fresh packaged Desktop attach remains an acceptance item in [`docs/TODO.md`](../../docs/TODO.md). Do not interpret host `ready/resident` health or an HTTPS health check as proof that the Desktop handshake works.

The Backend uses typed reverse-channel requests for Shell-owned operations. Native dialogs, local filesystem access, pet-state mutations, and activation effects remain Shell-owned. Local HTTP and MCP stay loopback-only and disabled by default.
