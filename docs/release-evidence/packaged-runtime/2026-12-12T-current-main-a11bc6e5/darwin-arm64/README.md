# Packaged Runtime Pending Packet — darwin-arm64

This is a pending structure packet prepared for the declared acceptance baseline `main@a11bc6e5` on 2026-12-12. No packaged artifact was available, so no runtime or native picker observation is claimed.

- Report: [packaged-runtime-smoke-report.json](./packaged-runtime-smoke-report.json)
- Runbook: [packaged-runtime-smoke-runbook.md](./packaged-runtime-smoke-runbook.md)
- Paired picker packet: [../../../desktop-picker/2026-12-12T-current-main-a11bc6e5/darwin-arm64/](../../../desktop-picker/2026-12-12T-current-main-a11bc6e5/darwin-arm64/)

For a real run, create a new session directory for the exact artifact and source commit, then fill its report through the allowlisted updater. Preserve this pending packet. The `sourceIdentity` field declares the planned baseline; it does not attest how an artifact was built. Target environment fields are empty because no target-platform observation was collected. `--allow-pending` is structure-only; strict validation must remain failing until every real observation is recorded.

Validate the source declaration with `--require-source-identity`. The current runbook includes this flag; legacy validators without it remain available for historical report compatibility. Before passing any check, retain the build record linking the actual artifact to the declared commit.
