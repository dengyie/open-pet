# Packaged Runtime Smoke — Windows x64

This append-only session ran the packaged Windows x64 app on `win32-x64-local-host` from
`main@df2e13f6865049bbb0dbfb8458c8cd0bf2e5d753` on 2026-12-11. The target machine built
the unpacked package with Electron 42.4.0 and recorded the generated artifact and runtime
evidence in this directory.

- Automated runtime result: **11/14 checks passed**.
- Passed: launch, pet window, transparent background, visible sprite, floating bubble, action playback, all four built-in packs, and final state.
- Remaining: the three picker-linked checks (`plugin-picker-evidence-linked`, `pet-picker-evidence-linked`, and `invalid-package-feedback`). They require a real interactive Windows packaged-app picker session.
- The artifact was unsigned in the collected report. The run proves runtime behavior only; it does not establish SmartScreen reputation, publisher trust, or release readiness.

This session is paired with the current source-bound picker packet only after a real picker report is collected. The existing historical 11/14 report remains preserved separately.
