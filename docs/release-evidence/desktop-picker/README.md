# Desktop Picker Evidence

This directory stores packaged native picker smoke reports and append-only target-platform packets. The latest archived local picker observation is [2026-10-08T21-01-48Z-darwin-arm64](./2026-10-08T21-01-48Z-darwin-arm64/): it records 8/9 checks, with `plugin-install-disabled` still pending because the reviewed plugin was not installed, and remains bound to its earlier unsigned artifact; it does not prove current release readiness.

The current source-bound pending packets are [macOS arm64](./2026-12-12T-current-main-a11bc6e5/darwin-arm64/) and [Windows x64](./2026-12-12T-current-main-a11bc6e5/win32-x64/), generated for `main@a11bc6e5` on 2026-12-12 without a packaged artifact or picker interaction. They contain no native picker observation and cannot establish release readiness.

Older picker archives remain bound to their recorded source and artifact. Pair a real picker run with the packaged-runtime report for the same artifact, and preserve every run as a new archive.

The superseded [2026-07-06T17-00-00Z-win32-x64-authenticated-artifact](./2026-07-06T17-00-00Z-win32-x64-authenticated-artifact/) packet and its [corrected archive rerun](./2026-07-06T16-46-49Z-win32-x64-authenticated-artifact-archive-rerun/) remain available for historical structure context; they are not current-source proof and do not prove current release readiness.
