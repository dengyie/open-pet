# Resident Desktop Attach Acceptance Implementation Plan

> **For agentic workers:** Execute this plan inline in the current isolated worktree with verification checkpoints.

**Goal:** Provide a safe, repeatable evidence packet for validating a packaged Desktop Shell attaching to a resident Backend without ever recording the session credential.

**Architecture:** Add a small JSON report contract and three maintenance entrypoints: create a pending packet, update one metadata/check field, and validate structural/readiness state. Add a generated runbook that lists the exact target-platform observations. The packet records only a validated SSH alias, artifact identity, status observations, and archive-safe relative evidence paths; it rejects secret-like fields, absolute paths, token-shaped values, and readiness claims without explicit non-disclosure confirmation.

**Tech Stack:** Node.js native test runner, CommonJS CLI scripts, JSON reports, Markdown runbooks.

## Global Constraints

- Keep credentials, session tokens, provider keys, and raw authorization headers out of reports, runbooks, logs, screenshots, and evidence paths.
- `gz-cvm` remains retired; remote acceptance requires an operator-supplied alias.
- A generated or partially filled packet is not a passing packaged Desktop acceptance.
- Host `ready/resident` and API health are separate observations from Desktop Shell attachment.
- Real platform, credential, and visual observations remain manual-required and must be recorded only on the target machine.
- Rebase onto latest `origin/main` before merge; preserve the protected main worktree and unrelated primary-development changes.

---

### Task 1: Define the report contract with failing tests

**Files:**
- Create: `scripts/validate-resident-desktop-attach-acceptance-report.js`
- Create: `tests/scripts/resident-desktop-attach-acceptance.test.js`

- [x] Add nine required check IDs: `artifact-source-match`, `remote-alias-explicit`, `resident-host-ready`, `accepted-session-handshake`, `rejected-session-handshake`, `authenticated-api`, `shell-reverse-channel`, `credential-not-disclosed`, and `session-end`.
- [x] Add tests for a structurally valid pending report, all-pass readiness, missing checks, raw token-like evidence, secret-like field names, absolute evidence paths, retired alias, and `recorded: true` credential policy.
- [x] Run the focused test file; the initial missing-module failure was replaced by a green contract suite.

### Task 2: Implement create/update/validate tooling

**Files:**
- Create: `scripts/create-resident-desktop-attach-acceptance-report.js`
- Create: `scripts/update-resident-desktop-attach-acceptance-report.js`
- Create: `scripts/create-resident-desktop-attach-acceptance-runbook.js`
- Modify: `scripts/validate-resident-desktop-attach-acceptance-report.js`
- Modify: `tests/scripts/resident-desktop-attach-acceptance.test.js`
- Modify: `package.json`

- [x] Implement `createResidentDesktopAttachAcceptanceReport()` with source/artifact/remote metadata, `credentialPolicy.recorded=false`, and all nine checks pending.
- [x] Implement a safe updater that changes only allowlisted metadata or one selected check, rejects unknown keys, resets stale acceptance after identity changes, and validates before writing.
- [x] Implement runbook generation from the report, including accepted/rejected handshakes, authenticated API, reverse-channel request, session end, and token non-disclosure instructions.
- [x] Add npm scripts: `create-resident-desktop-attach-acceptance-report`, `update-resident-desktop-attach-acceptance-report`, `create-resident-desktop-attach-acceptance-runbook`, and `validate-resident-desktop-attach-acceptance-report`.
- [x] Run focused tests and confirm all report/update/runbook cases pass, including real CLI process round trips.

### Task 3: Reconcile documentation and acceptance queue

**Files:**
- Modify: `docs/TODO.md`
- Modify: `docs/HANDOFF.md`
- Modify: `docs/release-checklist.md`
- Modify: `docs/README.md`
- Modify: `docs/project-context.json`
- Modify: `tests/docs/current-docs-authority.test.js`

- [x] Link the report contract and runbook commands from the current release checklist and documentation map.
- [x] Expand the open Desktop attach item to require the exact nine observations and an archive-safe report.
- [x] State that generated/partial packets remain pending and that host health cannot close Shell attach acceptance.
- [x] Add the new scripts to machine-readable validation and docs authority tests.

## Update and invalidation semantics

The updater works on a cloned report and writes only after validation succeeds. Changing source, environment, artifact, or remote identity resets every check to `pending` and clears `credentialPolicy.nonDisclosureConfirmed`; adding evidence paths or editing check evidence/notes clears the non-disclosure confirmation so the packet must be reviewed again. A check update records an observation without silently reusing a prior confirmation. CLI diagnostics avoid echoing report paths or operator-supplied values, and the validator treats token/path scanning as a defense-in-depth check that still requires manual non-disclosure review.

### Task 4: Verify, rebase, merge, and push

**Files:**
- No additional files unless verification exposes a reproducible defect.

- [x] Run focused report/docs tests, `npm run check:docs-drift`, `npm run check:api-contract`, `npm run check:channel-retirement`, and `git diff --check`.
- [ ] Run `npm run test:tools` only if the environment already has Electron; the current environment lacks the Electron dist and the run reached 703 passing tests before three Electron-dependent cases waited on the >10 MB download. No binary was downloaded.
- [x] Rebase onto latest `origin/main`, commit, push the branch, fast-forward protected `main`, and push `origin/main`.
- [x] Re-run docs and focused tests from the protected main worktree and confirm the primary development worktree remains untouched.
