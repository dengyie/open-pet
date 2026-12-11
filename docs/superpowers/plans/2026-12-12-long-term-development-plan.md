# OpenPet Long-Term Development Plan

> **For agentic workers:** Execute this plan task-by-task with a fresh verification checkpoint after each task. Keep `docs/TODO.md` as the only active queue and record completed implementation work in the current authority pages.

> Status: source/tooling hardening is complete through `e14defcb`; target-platform, resident-host, account-delivery, and visual acceptance items remain manual-required.

**Goal:** Keep OpenPet's current Shell/Backend architecture, release evidence, and operator documentation aligned while closing the remaining target-platform acceptance gaps with reproducible evidence.

**Architecture:** The Electron Shell remains the owner of native effects, pet state, and desktop secrets. The resident Backend owns HTTP, Jobs, persistence, and domain workflows; the Shell attaches through the authenticated sidecar/reverse-channel contract. Documentation will continue to separate source-level regressions, host-side readiness, packaged runtime evidence, and human platform acceptance.

**Tech Stack:** Electron, Node.js native test runner, TypeScript/Zod contracts, React/Vite Control Center, Backend sidecar, SQLite, shell operator scripts, JSON evidence reports, Markdown authority pages.

## Global Constraints

- Keep `PetService` as the single source of truth for pet state and action/event flows.
- Keep native picker, host effects, and desktop secrets in the Shell; do not expose credentials to renderer state, logs, evidence, or ordinary plugins.
- Keep local HTTP and MCP loopback-only and disabled by default.
- Do not modify the existing `cat_anime/` material structure.
- Treat `docs/TODO.md` as the only active work queue; dated plans and evidence remain historical unless explicitly linked there.
- Do not treat pending reports, host health, source regressions, or self-managed signature integrity as proof of packaged Desktop acceptance.
- Use UTF-8 without BOM for all edited files and preserve unrelated worktree changes.
- Before merging into `main`, rebase the feature branch onto the latest protected `main` and rerun the required gates.

---

### Task 1: Remove the retired deployment target from the active web-control installer

**Files:**
- Modify: `scripts/configure-openpet-web-control.sh`
- Test: `tests/scripts/install-openpet-backend-host.test.js`

**Interfaces:**
- Consumes: operator-provided `OPENPET_DOMAIN`, `OPENPET_MESH_IP`, TLS paths, and the deployed application root.
- Produces: a fail-closed installer that refuses to run without an explicit EasyTier mesh address and never embeds the retired `gz-cvm` target.

- [x] Replace the `gz-cvm` comment with a target-neutral operator instruction.
- [x] Remove the `10.144.144.8` default and require `OPENPET_MESH_IP` to be set before validating the EasyTier address.
- [x] Add static regression assertions proving the script has no retired default and contains the explicit-target guard.

### Task 2: Align current deployment documentation with the fail-closed installer

**Files:**
- Modify: `docs/deployment/openpet-mesh-backend.md`
- Modify: `tests/docs/current-docs-authority.test.js`

**Interfaces:**
- Consumes: the current production snapshot and the installer contract from Task 1.
- Produces: current operator guidance that names the current host as evidence, requires an operator-supplied mesh address, and confines `gz-cvm` to historical records.

- [x] Add the explicit `OPENPET_MESH_IP` requirement to the current topology/guardrail section.
- [x] Preserve historical `gz-cvm` evidence below the historical-record boundary without presenting it as an executable recipe.
- [x] Add a documentation authority assertion for the explicit target requirement and retired-target absence from the current section.

### Task 3: Run focused verification and record the result

**Files:**
- Modify: `docs/HANDOFF.md` only if the verified current status changes.
- Modify: `docs/TODO.md` only if a new reproducible gap is found or Task 1/2 changes the active queue.

**Interfaces:**
- Consumes: installer tests, documentation authority tests, syntax/build checks, API/channel/doc drift checks.
- Produces: evidence-backed status without promoting manual platform work to complete.

- [x] Run `node --test tests/scripts/install-openpet-backend-host.test.js tests/docs/current-docs-authority.test.js`.
- [x] Run `npm run check:docs-drift`.
- [x] Run `npm run build:contracts && npm run check:api-contract`.
- [x] Run `npm run check:channel-retirement` and `npm run check:syntax`.
- [x] Run `git diff --check` and inspect the final diff for scope and stale target references.

### Task 4: Continue the long-running acceptance queue

**Files:**
- Update only the evidence/report files named by the generated runbooks.
- Update: `docs/TODO.md` and `docs/HANDOFF.md` after each verified acceptance result.

**Interfaces:**
- Consumes: a current packaged artifact, target platform, operator account, resident host, and the report/runbook contracts already in `scripts/`.
- Produces: append-only macOS arm64, Windows x64, plugin-cleanup, and packaged Desktop → resident Backend acceptance evidence.

- [x] Generate and run a fresh macOS arm64 packaged-runtime packet against the current source baseline; the result is 11/14 with picker-linked checks pending.
- [x] Generate the paired current-source macOS picker packet and runbook; native picker observations remain pending.
- [x] Generate the current-main pending resident Desktop attach packet and runbook as the single operator entrypoint; no target-machine evidence is claimed.
- [x] Generate source-bound pending packaged-runtime and native-picker packets for macOS arm64 and Windows x64; no target-platform evidence is claimed.
- [ ] Append a current Windows x64 run closing the three picker-linked checks without rewriting the archived 11/14 report.
- [ ] Complete the remaining manual observations in the Windows packaged plugin-cleanup report.
- [ ] Run the nine-check resident Desktop attach packet, including accepted/rejected handshakes, authenticated API, Shell reverse channel, session end, and credential non-disclosure.
- [ ] Keep live Telegram/QQ/WeCom and production-art claims conditional on dedicated-account delivery and human visual/import review.

### Task 5: Merge and publish only after fresh verification

The completed steps below cover the initial installer and documentation delivery through `main@60fe7222`. Task 6 records the subsequent report-tooling iteration separately.

**Files:**
- Git history and protected `main`; no unrelated worktree cleanup.

**Interfaces:**
- Consumes: a clean feature branch, fresh verification output, and an up-to-date `main`.
- Produces: a reviewed commit on GitHub `main` with an auditable handoff.

- [x] Commit the focused implementation and documentation changes with a narrow message.
- [x] Fetch and rebase onto the latest `main`; resolve only task-owned conflicts.
- [x] Rerun the required focused and repository gates after the rebase.
- [x] Fast-forward or merge into the protected `main`, push `main`, and report the exact commit and any external acceptance items that remain open.

### Task 6: Preserve target and source identity across acceptance tooling

**Files:** `scripts/create-{packaged-runtime,desktop-picker}-smoke-report.js`, `scripts/validate-{packaged-runtime,desktop-picker}-smoke-report.js`, their runbook/updater scripts, `scripts/run-packaged-runtime-smoke.js`, `scripts/smoke-report-source-identity.js`, `packages/shared/src/openpet-contracts.ts`, and `tests/release/smoke-report-metadata.test.js` plus the existing runner/report tests.

**Interfaces:** Generators accept `arch`, `sourceBranch`, and `sourceCommit`; the optional report `sourceIdentity` holds the declared acceptance baseline. Validators and updaters accept `requireSourceIdentity`, exposed as `--require-source-identity`. The runner preserves the declaration and pairs only equal commit strings when either report declares a commit. A matching branch name is not required because the same commit can exist on several branches. This is metadata reconciliation, not artifact attestation.

- [x] Reproduce cross-platform architecture contamination and picker updater writes after failed validation with `node --test tests/release/smoke-report-metadata.test.js` (initially 7/12 failed).
- [x] Add explicit CLI architecture support, infer only from selected artifacts, and reject conflicting architectures.
- [x] Require explicit source declarations instead of inferring artifact provenance from the checkout. Reject malformed declarations; retain compatibility for old reports that omit the field.
- [x] Reproduce and repair runner source propagation and mismatched picker pairing (three failing focused runner tests turned green).
- [x] Validate picker updates before writing the report, preserving the original bytes on failure.
- [x] Reproduce generator-host leakage when foreign-platform artifacts exist (two failing regressions), keep cross-platform target environment empty, and make readiness fixtures supply explicit synthetic target observations.
- [x] Generate current-source macOS runtime/picker evidence and Windows pending packets for `e14defcba3714fa46915fdf48e889ea0bb99ff26`, retain blank target-environment evidence where no Windows artifact exists, and include source checks in runbooks.
- [x] Run final `npm run test:tools` (756/756), `npm run check:syntax`, `npm run build:contracts`, `npm run check:api-contract`, `npm run check:channel-retirement`, `npm run check:docs-drift`, and `git diff --check` after the implementation and packet edits. This records source/tooling verification only.
- [ ] Commit this iteration, rebase onto latest `origin/main`, verify the rebased change, fast-forward protected `main`, push, and verify the remote SHA.

The acceptance source/tooling baseline is `e14defcba3714fa46915fdf48e889ea0bb99ff26`; later documentation-only commits do not change it. Packet declarations are planned acceptance inputs, not artifact provenance or target-machine results. The separately archived resident attach packet retains its original source baseline.

**Remaining external work:** Task 4 remains open until a matching macOS/Windows artifact and target environment are available. Packaged Desktop attach additionally needs the current resident host and credential configured through Shell settings. Account delivery and production-art acceptance stay conditional. The pending JSON, source declaration, automated tests, and old archives cannot close these items.
