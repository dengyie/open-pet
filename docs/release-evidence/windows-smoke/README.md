# Windows Smoke Evidence

This directory stores Windows smoke workflow imports and later archive reruns.

- Latest local Windows x64 self-signed Authenticode integrity verification (ephemeral `Cert:\CurrentUser\My` certificate, SHA-256 PE signature integrity confirmed without adding root trust): [`2026-12-08-win32-x64-self-signed-integrity.md`](./2026-12-08-win32-x64-self-signed-integrity.md).
- Start with `2026-07-06T16-46-49Z-v1.0.1-rc.3-authenticated-artifact-archive-rerun/` for the current full CI archive shape, and use `2026-07-06T16-17-27Z-v1.0.1-rc.3-authenticated-artifact-import/` for the original imported pending report.

These archives are useful because they preserve Windows smoke provenance and signed-closure bookkeeping. They do not by themselves prove a real signed Windows smoke pass.
