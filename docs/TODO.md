# OpenPet Active Work Queue

> Last updated: 2026-12-10
> Baseline reviewed: `75b0e301` on `main` (2026-12-08); documentation review updated 2026-12-10

This is the only active project queue. The December Wave 5–10 implementation milestones are merged, but that does not mean every integration path was accepted. Keep the review findings below open until the runtime fixes and their tests land.

## P1: Target-Platform Acceptance

- [ ] Run a fresh macOS arm64 packaged-runtime and picker acceptance against the current source baseline. The latest archived macOS runtime report is from 2026-10-09 and predates the December changes; it is not evidence for the current build.
- [ ] Close the three picker-linked checks in the Windows x64 packaged-runtime report (`2026-12-08T08-19-16-506Z-win32-x64`) using the current packaged app. Keep the report's 11/14 result and pending/blocked statuses intact; append a new run rather than rewriting it.
- [ ] Complete the remaining manual observations in the Windows packaged plugin-cleanup report (`2026-12-08T09-39-39-773Z-win32-x64-packaged-plugin-cleanup`). Its 3/8 exit-confirmed checks are not full runtime acceptance.

These tasks validate only flows included in the demo. Self-managed signing proves artifact integrity, not notarization, Gatekeeper approval, SmartScreen reputation, or publisher trust. Paid certificates and notarization are out of scope. Start with [`release-checklist.md`](./release-checklist.md) and preserve the evidence trail described in [`release-evidence/README.md`](./release-evidence/README.md).

## P1: Runtime Integration Gaps

- [ ] Make remote Desktop-to-resident-Backend session authentication executable. The resident host requires `OPENPET_HOST_SESSION_TOKEN`, while the current Desktop coordinator passes only SSH alias and port and the connector receives no `sessionSecret`; host health or HTTPS checks do not prove a Shell can attach. Define Shell-owned secret storage/injection, pass the secret to the connector, and test the real coordinator-to-host handshake for both accepted and rejected credentials.

Creator dashboard retries and Shell retry-action, retry-identity, and accept-identity now propagate client cancellation through the HTTP/service bridge, `runExclusively`, the Creator command bridge, and the plugin command runner. Focused regressions cover process termination and prevention of post-cancel success mutation; implementation and verification details are in the [Creator cancellation plan](./superpowers/plans/2026-12-10-creator-cancellation-propagation.md). The remote session authentication item remains a source-confirmed gap and stays open until implementation and handshake evidence are reviewed.

## P2: Conditional Product Evidence

- [ ] If the demo claims live Telegram, QQ, or WeCom behavior, run an authorized real-account smoke on a dedicated account and record the result. Existing protocol tests and read-only credential probes do not prove account-level delivery.
- [ ] If generated artwork is presented as production-ready, complete the corresponding human review and import/activation checks. Keep provider completion, technical frame/atlas validity, and visual acceptance as separate claims. Follow [`pet-character-generation.md`](./pet-character-generation.md) and retain evidence in the release-evidence area.

## P2: Remote Backend Defaults

- [ ] Replace the retired `gz-cvm` SSH alias in settings defaults and connector fallbacks with an explicit empty/unconfigured state or a live documented alias. Until then, users selecting remote mode must set the SSH alias manually in Service settings.

## Closed Engineering Work

Wave 5–10 implementation, IPC retirement, shared-runtime extraction, module decomposition, Windows x64 packaged runner coverage, and the plugin/ASAR fixes are merged on the reviewed baseline. Their implementation history is closed; the runtime integration gaps above remain open. Add further items only when current source, test, or evidence review identifies a reproducible gap.

## Guardrails

- Keep `PetService` authoritative for pet state.
- Keep desktop secrets Shell-owned; keep resident-host secrets in a separately managed protected store. Neither path may expose credentials to renderer, API response, logs, evidence, or ordinary plugin data.
- Keep native picker and host effects in the Shell; the Backend must use typed reverse-channel requests.
- Keep local HTTP and MCP loopback-only and disabled by default.
- Keep extensions permission-limited and describe platform-specific process containment accurately.
- Do not modify the existing `cat_anime/` material layout.
