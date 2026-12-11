# Packaged Runtime Smoke — macOS arm64

This append-only session ran the packaged macOS arm64 app built from
`codex/packaged-runtime-smoke-isolation@e14defcba3714fa46915fdf48e889ea0bb99ff26`.
The commit is the runtime source baseline for this session; later documentation commits
do not change the packaged artifact.

- Automated runtime result: **11/14 checks passed**.
- Passed: launch, pet window, transparent background, visible sprite, floating bubble,
  action playback, all four built-in packs, and final state.
- Remaining: `plugin-picker-evidence-linked`, `pet-picker-evidence-linked`, and
  `invalid-package-feedback`. These require a real native picker interaction.
- macOS `codesign --verify --deep --strict` returned `Valid` for the locally built ad-hoc
  app. This proves local signature integrity only; it does not establish notarization,
  Gatekeeper approval, or release readiness.

The paired pending picker packet is
[`desktop-picker-smoke-report.json`](../../desktop-picker/2026-12-12T-current-e14defcb-darwin-arm64/desktop-picker-smoke-report.json).
No picker check is promoted to pass by this runtime session.
