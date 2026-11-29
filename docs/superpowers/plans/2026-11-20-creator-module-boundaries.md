# Creator module boundaries implementation plan

> **For agentic workers:** Execute inline using executing-plans, preserving the current worktree changes and reviewing each boundary before continuing.

**Goal:** Complete the responsibility split of Creator workflow service, backend runner and Host generation bridge without changing the progressive identity/idle/action contract.

**Architecture:** Keep public entry points as compatibility facades. Move cohesive implementations into modules with explicit imports and no reverse dependency on their facade. Keep mutable workflow state and generation leases with their owners; pass runtime context explicitly into action, checkpoint and package operations.

**Tech Stack:** CommonJS, Electron/Node, Sharp, TypeScript compiler analysis, Node native regression tests.

## Global constraints

- Preserve unrelated uncommitted work and the existing public exports/test access.
- Initial generation produces identity plus idle; optional actions remain independently replaceable.
- Video outputs use technical checks and direct use; do not introduce artistic quality gates.
- No Provider requests, media downloads, production deployment or evidence deletion.
- Keep source UTF-8 without BOM and leave `cat_anime/` untouched.

## Execution

- [x] Split desktop helpers into values, path guards, media IO, failure presentation, asset collection, candidate review, progress diagnostics and result/task views. Keep `createCreatorWorkflowService` and its public exports stable.
- [x] Extract desktop new-character and existing-action entry points, repair, identity/action acceptance and action import into context-based collaborators. Preserve progress state, rollback and reference approval.
- [x] Split backend candidate validation, Host output materialization, repair evidence, identity lifecycle and action acceptance/repair. Keep generation entry, leases and run-store integration explicit.
- [x] Split Host reference validation, evaluation calls, image preparation/metrics, keyframe generation, anchor generation, action task policy, canonical candidate pool, recovery and prepared poses. Keep Provider transport in the existing Provider module.
- [x] Split Host runtime action execution, candidate materialization, checkpoint publication and package construction using explicit runtime context. Keep runtime assembly and orchestrator wiring together.
- [x] Verify extracted modules load without facade cycles and retain public facade compatibility. Run focused regression tests after each split.
- [x] Run core, backend, tools, syntax/type/build, contract reconciliation, channel retirement, docs drift and diff checks. Core reused installed system Chrome through a temporary Playwright launch override; no browser binaries were downloaded.
- [x] Record the module map and fresh verification results in the existing generation documentation; link this plan there.

## Completion evidence (2026-11-20)

- Focused service, Backend runner and Host bridge/runtime tests: **275 passed**.
- Core: **2,972 passed, 1 skipped**.
- Backend: **476 passed**.
- Tools: **699 passed**.
- `check:syntax` including TypeScript and Control Center production build: passed; existing Vite chunk-size advisory remains.
- `build:contracts`, API reconciliation (**10 checks**), channel retirement, docs drift and `git diff --check`: passed.

## Verification commands

```sh
node --test tests/services/creator-workflow-service.test.js
node --test 'tests/examples/creator-studio-host-model-bridge*.test.js' 'tests/examples/creator-studio-backend-runner*.test.js'
npm run test:core
npm run test:backend
npm run test:tools
npm run check:syntax
npm run build:contracts
npm run check:api-contract
npm run check:channel-retirement
npm run check:docs-drift
git diff --check
```

Each extraction must preserve the original implementation body, use named dependencies, and avoid copying mutable state. Regression failures are investigated before further changes. No commits or deployment are part of this task.
