# Resident Desktop Attach Acceptance Runbook

> Generated from the acceptance report contract. This is an operator packet, not proof of acceptance.

## Scope

- Source: `main@acef0509`
- Target: `darwin-arm64`
- Remote alias: ``
- Host port: `48330`
- Artifact: `(recorded in report)`

Do not write the resident session credential, rejected credential, provider key, Bearer header, session token, or absolute private path into this runbook, the report, screenshots, logs, or transcripts. Host ready/resident health is a host observation and does not prove Desktop Shell attachment.

## Preflight

1. Use the exact packaged artifact named above on the target OS.
2. Confirm the operator supplied a live SSH alias in Service settings; `gz-cvm` is retired.
3. Use a dedicated acceptance profile and keep the resident credential in the Shell-owned secret store.
4. Keep evidence paths relative to the repository/evidence archive.

## Required observations

| # | Check | Status | Operator instruction |
| ---: | --- | --- | --- |
| 1 | artifact-source-match | pending | Record the target-machine observation in the report; do not paste credentials, authorization headers, session tokens, provider keys, or private absolute paths. Confirm artifact (recorded in report) was built from main@acef0509. |
| 2 | remote-alias-explicit | pending | Record the target-machine observation in the report; do not paste credentials, authorization headers, session tokens, provider keys, or private absolute paths. Confirm the operator entered SSH alias ; reject the retired gz-cvm alias. |
| 3 | resident-host-ready | pending | Record the target-machine observation in the report; do not paste credentials, authorization headers, session tokens, provider keys, or private absolute paths. Check the resident host health as ready/resident over the intended loopback/SSH path. |
| 4 | accepted-session-handshake | pending | Record the target-machine observation in the report; do not paste credentials, authorization headers, session tokens, provider keys, or private absolute paths. Save the Desktop session with the accepted credential and record only HTTP status plus a redacted success observation. |
| 5 | rejected-session-handshake | pending | Record the target-machine observation in the report; do not paste credentials, authorization headers, session tokens, provider keys, or private absolute paths. Repeat with a rejected credential and record only the refusal status/category; never record either credential. |
| 6 | authenticated-api | pending | Record the target-machine observation in the report; do not paste credentials, authorization headers, session tokens, provider keys, or private absolute paths. Call one authenticated API endpoint through the Desktop session and record status/path only. |
| 7 | shell-reverse-channel | pending | Record the target-machine observation in the report; do not paste credentials, authorization headers, session tokens, provider keys, or private absolute paths. Trigger one typed Shell reverse-channel request and record the request kind and safe result only. |
| 8 | credential-not-disclosed | pending | Record the target-machine observation in the report; do not paste credentials, authorization headers, session tokens, provider keys, or private absolute paths. Search renderer state, logs, screenshots, stdout/stderr, and report files for the credential; set nonDisclosureConfirmed only after review. |
| 9 | session-end | pending | Record the target-machine observation in the report; do not paste credentials, authorization headers, session tokens, provider keys, or private absolute paths. End the session, confirm resident session revocation/cleanup, and record the safe result. |

## Readiness gate

Run:

```bash
npm run validate-resident-desktop-attach-acceptance-report -- <report.json>
```

The validator passes only when all 9 checks pass, `credentialPolicy.recorded` is false, and `credentialPolicy.nonDisclosureConfirmed` is true. Use `--allow-pending` for an in-progress packet; that mode cannot support an acceptance claim.
