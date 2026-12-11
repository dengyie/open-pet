# Packaged Runtime Evidence

This directory stores packaged-runtime smoke reports, historical launched sessions, and pending operator packets. Every observation remains bound to its recorded build and platform.

The current source-bound pending packets are [macOS arm64](./2026-12-12T-current-main-a11bc6e5/darwin-arm64/) and [Windows x64](./2026-12-12T-current-main-a11bc6e5/win32-x64/), prepared for `main@a11bc6e5` on 2026-12-12. Each declares that acceptance baseline in `sourceIdentity`; no packaged artifact or runtime observation is recorded. These packets cannot establish release readiness.

The latest fresh-build Windows x64 demo run is [2026-12-08T08-19-16-506Z-win32-x64](./2026-12-08T08-19-16-506Z-win32-x64/): **11/14** checks passed with isolated temporary user data, covering built-in packs, floating bubble chat, action playback, and final state. Three picker-linked checks remain pending or blocked.

The latest archived macOS arm64 run is [2026-10-09T02-18-20-646Z-darwin-arm64](./2026-10-09T02-18-20-646Z-darwin-arm64/): **11/14** checks passed, but it predates the 2026-12-08 source baseline. The earlier [2026-10-08 runtime run](./2026-10-08T23-14-43-864Z-darwin-arm64/) remains 14/14 evidence for its earlier build. These reports do not prove current release readiness; code-level picker coverage does not replace desktop UI observation.

Historical packets such as [2026-07-06T17-00-00Z-darwin-arm64-authenticated-artifact](./2026-07-06T17-00-00Z-darwin-arm64-authenticated-artifact/) remain available for audit context. Use [docs/TODO.md](../../TODO.md) for the active acceptance queue and archive each real target-platform run in a new directory.
