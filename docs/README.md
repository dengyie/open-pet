# OpenPet Documentation Map

This is the single navigation page for project documentation. Read the current source for each kind of fact; dated plans and evidence explain history but do not define today's state.

## Current Sources

| Need | Authority |
| --- | --- |
| Product overview, install, and user-visible capabilities | [`../README.md`](../README.md) / [`../README.zh-CN.md`](../README.zh-CN.md) |
| Contributor constraints | [`../AGENTS.md`](../AGENTS.md) |
| Current repository status and verified gates | [`HANDOFF.md`](./HANDOFF.md) |
| The only active work queue | [`TODO.md`](./TODO.md) |
| Current machine-readable facts and route snapshot | [`project-context.json`](./project-context.json) |
| Current architecture and ownership boundaries | [`jishuwendang.md`](./jishuwendang.md) |
| Backend startup protocol and implementation notes | [`../services/backend/README.md`](../services/backend/README.md) |
| Local development, validation, and packaging procedure | [`development-workflow.md`](./development-workflow.md) |
| Test ownership and validation grades | [`testing-strategy.md`](./testing-strategy.md) |
| Current release verification and operator checks | [`release-checklist.md`](./release-checklist.md) |
| Long-term implementation sequence for the remaining queue | [`superpowers/plans/2026-12-12-long-term-development-plan.md`](./superpowers/plans/2026-12-12-long-term-development-plan.md) (subordinate to `TODO.md`) |
| Packaged Desktop → resident Backend acceptance packet | [`superpowers/plans/2026-12-12-resident-desktop-attach-acceptance.md`](./superpowers/plans/2026-12-12-resident-desktop-attach-acceptance.md), the current [pending packet](./release-evidence/resident-desktop-attach/2026-12-11T17-26-11Z-darwin-arm64-current-main-pending/), and the `create/update/validate-resident-desktop-attach-acceptance-*` scripts |
| Latest verified remote Backend deployment and topology | [`deployment/openpet-mesh-backend.md`](./deployment/openpet-mesh-backend.md) |
| Creator generation behavior | [`pet-character-generation.md`](./pet-character-generation.md) |
| OpenPet 2.0 Live2D & 2D Skeleton/Spine architecture and dev spec | [`superpowers/specs/2026-12-15-openpet-2.0-live2d-skeleton-dev-spec.md`](./superpowers/specs/2026-12-15-openpet-2.0-live2d-skeleton-dev-spec.md), [`superpowers/plans/2026-12-15-live2d-skeleton-architecture.md`](./superpowers/plans/2026-12-15-live2d-skeleton-architecture.md) |
| Muse video request and prompt contract | [`muse-video-api-contract.md`](./muse-video-api-contract.md), with implementation/review history in [`pet-generation-review.md`](./pet-generation-review.md) |
| Agent Awareness feature contract and implementation | [`agent-awareness-development-design.md`](./agent-awareness-development-design.md), [`agent-awareness-plugin-design.md`](./agent-awareness-plugin-design.md), [`../examples/plugins/agent-awareness/README.md`](../examples/plugins/agent-awareness/README.md) |
| Extension authoring and security boundaries | [`plugin-development.md`](./plugin-development.md), [`plugin-ecosystem-rules.md`](./plugin-ecosystem-rules.md), [`plugin-sandbox-evaluation.md`](./plugin-sandbox-evaluation.md) |
| Local HTTP/MCP usage and verified compatibility boundary | [`mcp-usage.md`](./mcp-usage.md), [`mcp-compatibility.md`](./mcp-compatibility.md) |
| API, contract, and IPC audit ledgers | [`refactor/03-api-contract.md`](./refactor/03-api-contract.md), [`refactor/15-channel-retirement.md`](./refactor/15-channel-retirement.md) |
| Evidence index | [`release-evidence/README.md`](./release-evidence/README.md) |

## How To Read The Repository

1. Start with the root README for product and setup.
2. Read `HANDOFF.md` for the current verified state and `TODO.md` for open acceptance work.
3. Use `jishuwendang.md` to find the owning runtime boundary, then read the subsystem reference and its tests.
4. Use `development-workflow.md` and `testing-strategy.md` before changing code.
5. Treat dated evidence as proof only for the exact build, platform, and checks recorded in that archive.

## Historical Records

- `phases/` and `reviews/` preserve implementation and review history.
- `release-evidence/` preserves generated reports, logs, and target-platform observations. Never rewrite evidence to make it match current expectations.
- `superpowers/plans/` and `superpowers/specs/` preserve dated plans and designs. A plan is not active unless `TODO.md` links it as an open task.
- `refactor/` task cards and state snapshots preserve migration history. The API contract and IPC retirement files linked above remain reconciliation inputs; other task cards do not define current architecture.
- [`development-summary.md`](./development-summary.md) and [`project-status-review.md`](./project-status-review.md) are retained legacy aliases that route to the current sources.
- [`project-documentation-design.md`](./project-documentation-design.md), [`openpet-current-todo-architecture.md`](./openpet-current-todo-architecture.md), and dated development plans are historical design records, not additional active queues.
- [`desktop-release-design.md`](./desktop-release-design.md) and [`release-checklist-history-2026-10-27.md`](./release-checklist-history-2026-10-27.md) preserve the superseded October release design and procedure.
- [`README-map-2026-12-08.md`](./README-map-2026-12-08.md), [`HANDOFF-history-2026-12-08.md`](./HANDOFF-history-2026-12-08.md), and [`TODO-history-2026-12-08.md`](./TODO-history-2026-12-08.md) preserve the previous navigation, handoff, and queue snapshots.

## Documentation Rules

- Keep current status in `HANDOFF.md`; keep unresolved work only in `TODO.md`.
- Keep architecture ownership in `jishuwendang.md`; put subsystem details in their domain references.
- Keep command instructions in `development-workflow.md` and test scope in `testing-strategy.md`.
- Keep `project-context.json` compact and aligned with source paths, `package.json`, and the API/IPC checkers.
- Update only the current document that owns a changed fact. Do not update phase reports or release evidence to mirror newer code.
- Do not add a new roadmap, status summary, or active TODO file. Link any approved dated plan from `TODO.md` and demote it when the work closes.
