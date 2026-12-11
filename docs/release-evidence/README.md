# Release Evidence Index

This directory is the maintainer entrypoint for archived evidence artifacts.

## Current Acceptance Evidence

- Latest macOS arm64 packaged runtime: [`2026-12-11T22-16-50-373Z-darwin-arm64`](./packaged-runtime/2026-12-11T22-16-50-373Z-darwin-arm64/). It records 11/14 automated checks against runtime baseline `e14defcb`, with local ad-hoc signature integrity `Valid`; the three picker-linked checks remain pending.
- Latest Windows x64 packaged runtime: [`2026-12-11T21-00-31-523Z-win32-x64`](./packaged-runtime/2026-12-11T21-00-31-523Z-win32-x64/). It records 11/14 automated checks against the preceding `df2e13f6` baseline, with an unsigned unpacked artifact and three picker-linked checks pending or blocked. It is historical until rerun against the current source baseline.
- Current packaged Desktop → resident Backend packet: [`2026-12-11T17-26-11Z-darwin-arm64-current-main-pending`](./resident-desktop-attach/2026-12-11T17-26-11Z-darwin-arm64-current-main-pending/). It is a pending operator packet targeting the reviewed runtime source baseline `main@acef0509`; the packet index was added by documentation commit `80af0d60`. No target-machine attachment or credential observation has been recorded.
- Latest Windows packaged runner matrix: plugin cleanup [`2026-12-08T09-39-39-773Z-win32-x64-packaged-plugin-cleanup`](./plugin-cleanup-evidence/2026-12-08T09-39-39-773Z-win32-x64-packaged-plugin-cleanup/), Create UI [`2026-12-08T09-51-48-237Z-win32-x64-packaged-create-ui`](./create-packaged-ui/2026-12-08T09-51-48-237Z-win32-x64-packaged-create-ui/), Creator runtime [`2026-12-08T09-46-14-400Z-win32-x64-packaged-creator-studio`](./creator-studio-packaged/2026-12-08T09-46-14-400Z-win32-x64-packaged-creator-studio/), and Creator UI [`2026-12-08T10-18-35-872Z-win32-x64-packaged-creator-studio-ui`](./creator-studio-packaged-ui/2026-12-08T10-18-35-872Z-win32-x64-packaged-creator-studio-ui/).
- The Windows self-signed Authenticode report ([`2026-12-08-win32-x64-self-signed-integrity.md`](./windows-smoke/2026-12-08-win32-x64-self-signed-integrity.md)) records signature integrity only, not SmartScreen reputation or publisher trust.
- The latest historical macOS arm64 packaged-runtime report remains [`2026-10-09T02-18-20-646Z-darwin-arm64`](./packaged-runtime/2026-10-09T02-18-20-646Z-darwin-arm64/); it predates the December refactor and is not current-release proof.
- Current source-bound packaged runtime packets for `main@e14defcba3714fa46915fdf48e889ea0bb99ff26`: [macOS arm64](./packaged-runtime/2026-12-11T22-16-50-373Z-darwin-arm64/) and [Windows x64](./packaged-runtime/2026-12-12T-current-e14defcb/win32-x64/). The macOS packet has real automated runtime evidence; Windows remains pending until a target artifact is built. The macOS archive was captured on the feature branch before this commit was merged, and its run README preserves that provenance.
- Current source-bound desktop picker packets for `main@e14defcba3714fa46915fdf48e889ea0bb99ff26`: [macOS arm64](./desktop-picker/2026-12-12T-current-e14defcb-darwin-arm64/) and [Windows x64](./desktop-picker/2026-12-12T-current-e14defcb/win32-x64/). All nine checks remain pending; no native picker interaction is claimed.

- Agent awareness smoke: [`agent-awareness-local-smoke/`](./agent-awareness-local-smoke/)
- AI provider smoke: [`ai-provider-smoke/`](./ai-provider-smoke/)
- Remote Backend mesh smoke: [`remote-backend/`](./remote-backend/)
- Telegram account smoke: [`telegram-account-smoke/`](./telegram-account-smoke/)
- AI Talk smoke: [`ai-talk-local-smoke/`](./ai-talk-local-smoke/)
- Creator Studio provider smoke: [`creator-studio-provider-smoke/`](./creator-studio-provider-smoke/)
- Public release metadata: [`release-public-assets/`](./release-public-assets/)
- macOS public-asset verification: [`macos-release-evidence/`](./macos-release-evidence/)
- macOS workflow-artifact imports and parser reruns: [`macos-release-evidence-archive/`](./macos-release-evidence-archive/)
- Windows smoke provenance: [`windows-smoke/`](./windows-smoke/)
- Desktop picker evidence: [`desktop-picker/`](./desktop-picker/)
- Packaged runtime evidence: [`packaged-runtime/`](./packaged-runtime/)
- Signed release closure audits: [`signed-release-closure/`](./signed-release-closure/)
- Community-source discovery and intake: [`plugin-community-source-discovery-report/`](./plugin-community-source-discovery-report/), [`plugin-community-source-intake-report/`](./plugin-community-source-intake-report/), [`plugin-community-source-invitation-kit/`](./plugin-community-source-invitation-kit/)

The latest real-Codex Agent Awareness smoke is at docs/release-evidence/agent-awareness-local-smoke/2026-10-08T22-40-35-815Z/: 19 sessions, 515 events, zero malformed, unknown, or unsupported lifecycle records, and passing automated redaction checks. Dashboard usefulness and pet speech/noise remain pending human review.

Creator Studio provider smoke archives prove provider reachability, command/data flow, and generated asset pipeline wiring. They do not prove final pet visual identity or production asset quality; generated pets still require human review or a future explicit visual-fidelity gate against the user's original image.

## Supporting Rehearsals And Tooling Evidence

- Plugin author rehearsal: [`plugin-author-rehearsal/`](./plugin-author-rehearsal/)
- Plugin remote-source rehearsal: [`plugin-remote-source-submission-rehearsal/`](./plugin-remote-source-submission-rehearsal/)
- Plugin real-world rehearsal: [`plugin-real-world-submission-rehearsal/`](./plugin-real-world-submission-rehearsal/)
- Plugin cleanup evidence: [`plugin-cleanup-evidence/`](./plugin-cleanup-evidence/) (latest Windows x64 packaged cleanup: [`2026-12-12T-current-main-df2e13f6-win32-x64-packaged-plugin-cleanup/`](./plugin-cleanup-evidence/2026-12-12T-current-main-df2e13f6-win32-x64-packaged-plugin-cleanup/), 3/8 checks; historical until rerun against `e14defcb`)
- Packaged Create UI smoke: [`create-packaged-ui/`](./create-packaged-ui/) ([`2026-12-08T09-51-48-237Z-win32-x64-packaged-create-ui/`](./create-packaged-ui/2026-12-08T09-51-48-237Z-win32-x64-packaged-create-ui/))
- Packaged Creator Studio evidence: [`creator-studio-packaged/`](./creator-studio-packaged/) ([`2026-12-08T09-46-14-400Z-win32-x64-packaged-creator-studio/`](./creator-studio-packaged/2026-12-08T09-46-14-400Z-win32-x64-packaged-creator-studio/))
- Packaged Creator Studio UI E2E: [`creator-studio-packaged-ui/`](./creator-studio-packaged-ui/) ([`2026-12-08T10-18-35-872Z-win32-x64-packaged-creator-studio-ui/`](./creator-studio-packaged-ui/2026-12-08T10-18-35-872Z-win32-x64-packaged-creator-studio-ui/))

## Synthetic Coverage Boundaries

- `tests/scripts/mock-agent-awareness-flow.test.js` rehearses the shipped agent-awareness smoke, archive, and manual-acceptance update CLI chain with sanitized synthetic Codex data. It does not replace a real archived Codex session or human desktop acceptance.
- `tests/scripts/mock-plugin-community-source-flow.test.js` rehearses the shipped community-source intake, evidence, and discovery CLI chain against a synthetic compatible archive. It does not replace a real compatible third-party `plugin.json` package or external trust review.
- `tests/release/mock-picker-runtime-flow.test.js` rehearses the shipped macOS evidence/archive, Windows smoke/picker/runtime, and signed release-closure CLI chain against synthetic signed fixtures. It does not replace real signed artifacts, real packaged-app observation, or manual release review.
- `tests/release/mock-packaged-provider-flow.test.js` rehearses the shipped packaged Create and packaged Creator Studio provider-path CLIs against a provider-ready app shim. It does not replace a real configured packaged provider session.

## Reading Rules

- Start with the category README, then open the newest or current session it points to.
- Treat session timestamps and names as part of the evidence meaning; newer is not always “better” if the README marks an archive as historical, intermediate, or structure-only.
- Use [`../HANDOFF.md`](../HANDOFF.md) for current verified repository state and [`../TODO.md`](../TODO.md) for open acceptance work. This archive index records evidence scope; it does not establish current release readiness by itself.

These archives are useful because they preserve specific evidence packets, provenance, and negative release truth over time. They do not by themselves prove current release readiness, future runtime behavior, or external ecosystem compatibility.
