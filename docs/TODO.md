# OpenPet Active Work Queue

> Last updated: 2026-12-12
> Reviewed runtime baseline: `e5a7cb61` on `main` (2026-12-11); source/tooling baseline: `988be2f4` (2026-12-12)

This is the only active project queue. The December Wave 5–10 implementation milestones are merged; the remaining entries track unverified acceptance, conditional product evidence, or a separate default migration.

The execution sequence for the remaining work is [`long-term-development-plan.md`](./superpowers/plans/2026-12-12-long-term-development-plan.md). This plan is subordinate to this queue and does not create a second backlog.

## P1: Target-Platform Acceptance

- [ ] Run a fresh macOS arm64 packaged-runtime and picker acceptance against the current source baseline. Source-bound pending packets are [`packaged runtime`](./release-evidence/packaged-runtime/2026-12-12T-current-main-988be2f4/darwin-arm64/) and [`desktop picker`](./release-evidence/desktop-picker/2026-12-12T-current-main-988be2f4/darwin-arm64/); use them only with a real packaged artifact. The smoke runner now isolates each run with a temporary user-data directory, but the locally built ad-hoc artifact tested on 2026-12-11 stalled in macOS/Electron startup before emitting evidence; repeat with a manually approved or target-signed artifact and record any startup dialog. The latest archived macOS runtime report is from 2026-10-09 and predates the December changes; it is not evidence for the current build.
- [ ] Close the three picker-linked checks in the Windows x64 packaged-runtime report (`2026-12-08T08-19-16-506Z-win32-x64`) using the current packaged app. The source-bound pending packets are [`packaged runtime`](./release-evidence/packaged-runtime/2026-12-12T-current-main-988be2f4/win32-x64/) and [`desktop picker`](./release-evidence/desktop-picker/2026-12-12T-current-main-988be2f4/win32-x64/); use them only with a real packaged artifact. Keep the report's 11/14 result and pending/blocked statuses intact; append a new run rather than rewriting it.
- [ ] Complete the remaining manual observations in the Windows packaged plugin-cleanup report (`2026-12-08T09-39-39-773Z-win32-x64-packaged-plugin-cleanup`). Its 3/8 exit-confirmed checks are not full runtime acceptance.

These tasks validate only flows included in the demo. Self-managed signing proves artifact integrity, not notarization, Gatekeeper approval, SmartScreen reputation, or publisher trust. Paid certificates and notarization are out of scope. Start with [`release-checklist.md`](./release-checklist.md) and preserve the evidence trail described in [`release-evidence/README.md`](./release-evidence/README.md).

## P1: Runtime Integration Gaps

- [x] Make remote Desktop-to-resident-Backend session authentication executable. The Shell stores the resident host credential in SecretService, using Electron `safeStorage` when available and its reported 0600 plaintext fallback otherwise. The coordinator injects it into the SSH connector, which sends it only as the Bearer credential on `POST /__openpet/session`. Service settings accept a one-shot token input and expose only a configured/not-configured state. Focused regressions cover accepted credential forwarding, rejected credentials, credential save/clear, coordinator propagation, and secret non-echoing.
- [ ] Run a fresh packaged Desktop-to-resident-Backend attach acceptance against the current source baseline using the [acceptance report contract](./superpowers/plans/2026-12-12-resident-desktop-attach-acceptance.md). Generate or continue the packet with `npm run create-resident-desktop-attach-acceptance-report`; the current macOS arm64 pending packet is [`2026-12-11T17-26-11Z-darwin-arm64-current-main-pending`](./release-evidence/resident-desktop-attach/2026-12-11T17-26-11Z-darwin-arm64-current-main-pending/). Use its generated runbook with the exact packaged artifact and resident host. Record the operator-supplied remote SSH alias, resident host `ready/resident` health, accepted and rejected `POST /__openpet/session` handshakes, authenticated API access, one Shell reverse-channel request, session end, and credential non-disclosure review. Confirm that the credential is absent from renderer state, logs, screenshots, transcripts, and archived evidence. Host health and HTTPS API checks remain host-side evidence only and cannot close the Desktop attach item.

Creator dashboard retries and Shell retry-action, retry-identity, and accept-identity now propagate client cancellation through the HTTP/service bridge, `runExclusively`, the Creator command bridge, and the plugin command runner. Focused regressions cover process termination and prevention of post-cancel success mutation; implementation and verification details are in the [Creator cancellation plan](./superpowers/plans/2026-12-10-creator-cancellation-propagation.md). Resident session authentication is implemented with focused accepted/rejected credential coverage; the separate packaged Desktop acceptance remains open above.

## P2: Conditional Product Evidence

- [ ] If the demo claims live Telegram, QQ, or WeCom behavior, run an authorized real-account smoke on a dedicated account and record the result. Existing protocol tests and read-only credential probes do not prove account-level delivery.
- [ ] If generated artwork is presented as production-ready, complete the corresponding human review and import/activation checks. Keep provider completion, technical frame/atlas validity, and visual acceptance as separate claims. Follow [`pet-character-generation.md`](./pet-character-generation.md) and retain evidence in the release-evidence area.

## Closed Engineering Work

Wave 5–10 implementation, IPC retirement, shared-runtime extraction, module decomposition, Windows x64 packaged runner coverage, plugin/ASAR fixes, and the retired `gz-cvm` alias migration are merged on the reviewed baseline. The migration now uses an empty alias for new or incomplete settings, converts the exact retired value during settings hydration and service save, and rejects remote mode until an operator supplies a validated live alias. Its implementation plan and focused regression evidence are recorded in [`remote Backend default alias migration`](./superpowers/plans/2026-12-11-remote-backend-default-alias-migration.md). Their implementation history is closed; only the separately listed acceptance and conditional items remain open. Add further items only when current source, test, or evidence review identifies a reproducible gap.

## Guardrails

- Keep `PetService` authoritative for pet state.
- Keep desktop secrets Shell-owned; keep resident-host secrets in a separately managed protected store. Neither path may expose credentials to renderer, API response, logs, evidence, or ordinary plugin data.
- Keep native picker and host effects in the Shell; the Backend must use typed reverse-channel requests.
- Keep local HTTP and MCP loopback-only and disabled by default.
- Keep extensions permission-limited and describe platform-specific process containment accurately.
- Do not modify the existing `cat_anime/` material layout.
