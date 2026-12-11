# Packaged Runtime Evidence

This directory stores packaged-runtime smoke reports, historical launched sessions, and pending operator packets. Every observation remains bound to its recorded build and platform.

The current source-bound packets are [macOS arm64](./2026-12-12T-current-e14defcb-darwin-arm64/) and [Windows x64](./2026-12-12T-current-e14defcb/win32-x64/), targeting `main@e14defcba3714fa46915fdf48e889ea0bb99ff26`. The macOS packet has a paired real runtime session; the Windows packet is pending because no Windows artifact was available after the evidence-tool fixes. Neither packet establishes release readiness by itself. The run archive keeps its pre-merge feature-branch provenance.

The latest macOS arm64 packaged runtime is [2026-12-11T22-16-50-373Z-darwin-arm64](./2026-12-11T22-16-50-373Z-darwin-arm64/): **11/14** automated checks passed against the `e14defcb` runtime baseline, with local signature integrity `Valid`. The three native-picker checks remain pending. The latest Windows x64 packaged runtime is [2026-12-11T21-00-31-523Z-win32-x64](./2026-12-11T21-00-31-523Z-win32-x64/), recorded against the preceding `df2e13f6` baseline with an unsigned unpacked artifact; it is historical until rerun against `e14defcb`.

The latest fresh-build Windows x64 demo run is [2026-12-08T08-19-16-506Z-win32-x64](./2026-12-08T08-19-16-506Z-win32-x64/): **11/14** checks passed with isolated temporary user data, covering built-in packs, floating bubble chat, action playback, and final state. Three picker-linked checks remain pending or blocked.

The latest archived macOS arm64 run is [2026-10-09T02-18-20-646Z-darwin-arm64](./2026-10-09T02-18-20-646Z-darwin-arm64/): **11/14** checks passed, but it predates the 2026-12-08 source baseline. The earlier [2026-10-08 runtime run](./2026-10-08T23-14-43-864Z-darwin-arm64/) remains 14/14 evidence for its earlier build. These reports do not prove current release readiness; code-level picker coverage does not replace desktop UI observation.

Historical packets such as [2026-07-06T17-00-00Z-darwin-arm64-authenticated-artifact](./2026-07-06T17-00-00Z-darwin-arm64-authenticated-artifact/) remain available for audit context. Use [docs/TODO.md](../../TODO.md) for the active acceptance queue and archive each real target-platform run in a new directory.
