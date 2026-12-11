# OpenPet Packaged Desktop Acceptance

> Last updated: 2026-12-12
> Reviewed runtime baseline: `e14defcb` (`main`, 2026-12-12); current source/tooling baseline: `e14defcb` before the documentation merge

This checklist covers source validation, packaged-app evidence, and platform acceptance. Current open acceptance work is tracked only in [`TODO.md`](./TODO.md); the current repository baseline and known evidence limits are summarized in [`HANDOFF.md`](./HANDOFF.md). The [`release-evidence/README.md`](./release-evidence/README.md) index links to immutable run archives.

## Distribution Policy

- OpenPet targets macOS and Windows desktop. Linux support is deferred; mobile is out of scope.
- Use self-managed signing only. Do not add paid signing, notarization, or publisher-certificate requirements.
- A valid signature establishes artifact integrity only. It does not establish Gatekeeper approval, SmartScreen reputation, or publisher trust.
- Demo/runtime evidence applies only to the exact source, platform, artifact, and checks recorded in its archive.

## Current Evidence

| Platform or area | Latest relevant observation | Remaining limit |
| --- | --- | --- |
| macOS arm64 packaged runtime | 11/14 checks passed on 2026-12-11 against `e14defcb`; report: [`packaged-runtime/2026-12-11T22-16-50-373Z-darwin-arm64/`](./release-evidence/packaged-runtime/2026-12-11T22-16-50-373Z-darwin-arm64/) | Three picker-linked checks remain pending; local ad-hoc signature integrity is `Valid` only. |
| Windows x64 packaged runtime | 11/14 checks passed on 2026-12-11 against preceding `df2e13f6`; report: [`packaged-runtime/2026-12-11T21-00-31-523Z-win32-x64/`](./release-evidence/packaged-runtime/2026-12-11T21-00-31-523Z-win32-x64/) | Historical until rebuilt from `e14defcb`; three picker-linked checks remain pending or blocked. |
| Windows plugin cleanup | 3/8 exit-confirmed checks passed in the latest collected packet; report: [`plugin-cleanup-evidence/2026-12-12T-current-main-df2e13f6-win32-x64-packaged-plugin-cleanup/`](./release-evidence/plugin-cleanup-evidence/2026-12-12T-current-main-df2e13f6-win32-x64-packaged-plugin-cleanup/) | Historical after evidence-tool fixes; five cleanup observations remain. |
| Windows signature integrity | Ephemeral self-signed Authenticode integrity was verified on 2026-12-08; details: [`windows-smoke/2026-12-08-win32-x64-self-signed-integrity.md`](./release-evidence/windows-smoke/2026-12-08-win32-x64-self-signed-integrity.md) | This does not prove trust or SmartScreen reputation. |
| Packaged Desktop → resident Backend | Pending operator packet remains source-bound to its prior baseline. | Requires target host, operator alias, credential handshake, reverse-channel observation, and non-disclosure review. |

These results do not establish full platform release readiness. Do not rewrite archived reports to close a gap; record a new run against the candidate artifact.

## Source And Build Gates

Run the release workflow for the exact candidate commit. It is the source of truth for platform build steps. For new packaged runtime and picker acceptance, declare `sourceIdentity.branch` and `sourceIdentity.commit` with `--source-branch` and `--source-commit`, and validate with `--require-source-identity`. Use the full commit hash consistently for paired reports. Legacy validation without this flag remains available for historical reports; it does not establish source identity. The declaration is metadata, so retain a build record matching the actual artifact to that commit before recording observations. Before building locally or reviewing a candidate, run the matching project checks:

```bash
npm ci
npm run build:contracts
npm run check:api-contract
npm run check:channel-retirement
npm run check:docs-drift
npm test
npm run test:control-center
npm run test:web-control
npm run check:syntax
```

For local development, `npm run pack` creates an unpacked package and `npm run dist -- --publish never` builds host-platform distribution artifacts. Windows x64 signing and packaging are performed by the Windows release workflow, which creates an ephemeral self-signed certificate, checks Authenticode integrity, then removes the temporary signing material.

## Packaged Runtime And Picker Evidence

Run the packaged smoke against the artifact being evaluated, not an earlier local build:

```bash
npm run run-packaged-runtime-smoke -- --app <OpenPet.app-or-exe> --source-branch main --source-commit <full-candidate-commit> --output-dir docs/release-evidence/packaged-runtime
npm run validate-packaged-runtime-smoke-report -- <session>/packaged-runtime-smoke-report.json --require-source-identity
```

The smoke runner creates an isolated temporary `OPENPET_USER_DATA_DIR` for each run and removes it after the child exits. This avoids a stale shared Electron profile or single-instance lock contaminating evidence. If an operator supplies `OPENPET_USER_DATA_DIR`, the runner passes that path through and leaves it untouched; use an isolated path when reproducing a failure.

The runner treats a synchronous spawn error, a child `error`, or an exit before evidence as a failed invocation and preserves bounded stdout/stderr diagnostics. It drains child output before writing those files, redacts known credential patterns, exact secret values from token/secret-like environment variables, and private local paths, and reports transcript basenames in the error. A timeout with no evidence remains an inconclusive startup observation. Transcript files do not count as runtime evidence or change report readiness; only the packaged app's evidence file and all required checks can do that.

On macOS, an ad-hoc local artifact can still be stopped by an OS or Electron startup dialog before JavaScript reaches `app.ready`. A timeout without an evidence file is therefore an inconclusive launch observation, not a passing or failing runtime result. Record the artifact, exact command, timeout, and any visible/system dialog, then repeat with a signed or manually approved artifact on the target machine.

Generate and complete the native picker report on the matching target OS. A pending report or generated runbook is a work packet, not a passing result:

```bash
npm run create-desktop-picker-smoke-report -- --platform <darwin-or-win32> --arch <arm64-or-x64> --source-branch main --source-commit <full-candidate-commit> --release-dir release --output release/desktop-picker-smoke-report.json
npm run create-desktop-picker-smoke-runbook -- release/desktop-picker-smoke-report.json --output release/desktop-picker-smoke-runbook.md
npm run update-desktop-picker-smoke-report -- release/desktop-picker-smoke-report.json --list-checks
npm run update-desktop-picker-smoke-report -- release/desktop-picker-smoke-report.json --check <required-check-id> --status pass --evidence "<observed result>"
npm run validate-desktop-picker-smoke-report -- release/desktop-picker-smoke-report.json --require-source-identity
```

Only link a completed picker report into the packaged-runtime report after all required picker checks have concrete evidence. Use `--allow-pending` only to validate an in-progress report; it cannot support a passing claim. Use `--require-signature-integrity` only when checking the local artifact signature, and do not describe that result as OS trust.

To prepare a runtime packet before the artifact exists, use `create-packaged-runtime-smoke-report` with the same platform, architecture, and source flags. Use `--allow-any-platform` only for structure preparation on another OS. Architecture inference uses selected artifacts only and rejects conflicts with an explicit `--arch`. The runner rejects paired reports with different or missing commit declarations when either report declares one. Neither a commit declaration nor matching artifact names constitute build provenance: use a new pending report for each different source or artifact and never transplant passed checks. Cross-platform generation leaves target environment fields empty even when artifacts exist; fill those fields from the actual target machine before readiness validation. A Windows packet prepared on macOS must not present the macOS generator environment as observed Windows runtime evidence.

For packaged Desktop → resident Backend attachment, create a separate acceptance packet and runbook. The packet deliberately accepts only a non-secret SSH alias and archive-safe evidence paths:

```bash
npm run create-resident-desktop-attach-acceptance-report -- \
  --platform <darwin-or-win32> --arch <arm64-or-x64> \
  --branch main --commit <candidate-commit> \
  --version <version> --app <relative-artifact-path> \
  --ssh-alias <operator-supplied-alias> \
  --output <session>/resident-desktop-attach-acceptance-report.json
npm run create-resident-desktop-attach-acceptance-runbook -- \
  <session>/resident-desktop-attach-acceptance-report.json
npm run update-resident-desktop-attach-acceptance-report -- \
  <session>/resident-desktop-attach-acceptance-report.json --list-checks
npm run validate-resident-desktop-attach-acceptance-report -- \
  <session>/resident-desktop-attach-acceptance-report.json --allow-pending
```

The nine required observations are artifact/source match, explicit alias, resident `ready/resident` health, accepted and rejected session handshakes, authenticated API access, Shell reverse-channel behavior, credential non-disclosure, and session end. A pending packet or host health result is not Desktop attachment acceptance; host health does not prove Desktop Shell attachment. The readiness validator rejects secret-like fields, token-shaped evidence, absolute paths, the retired `gz-cvm` alias, and any packet that does not explicitly confirm `credentialPolicy.nonDisclosureConfirmed=true`. The scanner is defense in depth; the operator must still manually review renderer state, logs, screenshots, transcripts, and linked evidence. Never put the resident credential, Bearer header, session token, provider key, or raw private path in the report or linked evidence.

## Evidence Handling

- Record the candidate commit, platform, architecture, artifact, and exact checks in each new evidence session.
- Keep runtime, picker, plugin-cleanup, signature-integrity, provider, and human review claims separate.
- Keep screenshots, reports, manifests, and transcripts in a new timestamped session directory. Do not overwrite an existing run.
- Never include signing keys, API keys, private user paths, raw prompts, or secret-bearing plugin data in evidence.
- Use [`TODO.md`](./TODO.md) as the only place to track acceptance gaps. Move an item only after its matching evidence has been reviewed.

The superseded October procedure is preserved in [`release-checklist-history-2026-10-27.md`](./release-checklist-history-2026-10-27.md); it includes legacy status and commands and is not a current runbook.
