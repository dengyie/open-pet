# Desktop Picker Pending Packet — darwin-arm64

This is a pending structure packet prepared for the declared acceptance baseline `main@988be2f4` on 2026-12-12. No packaged artifact or native picker interaction was available, so no picker observation is claimed.

- Report: [desktop-picker-smoke-report.json](./desktop-picker-smoke-report.json)
- Runbook: [desktop-picker-smoke-runbook.md](./desktop-picker-smoke-runbook.md)
- Paired runtime packet: [../../../packaged-runtime/2026-12-12T-current-main-988be2f4/darwin-arm64/](../../../packaged-runtime/2026-12-12T-current-main-988be2f4/darwin-arm64/)

For a real run, create a new session directory for the exact artifact and source commit, then fill its report through the allowlisted updater. Preserve this pending packet. The `sourceIdentity` field declares the planned baseline; it does not attest how an artifact was built. Target environment fields are empty because no target-platform observation was collected. `--allow-pending` is structure-only; strict validation must remain failing until every picker check has real evidence.

Validate the source declaration with `--require-source-identity`. The current runbook includes this flag; legacy validators without it remain available for historical report compatibility. Before passing any check, retain the build record linking the actual artifact to the declared commit.
