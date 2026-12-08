# Packaged Creator Studio UI E2E Evidence

This directory stores real packaged Electron Creator Studio end-to-end UI handoff archives produced by `scripts/run-packaged-creator-studio-ui-e2e.js`.

- Latest Windows x64 unpacked session (`electron@42.4.0`, `win32-x64`, `--backend fixture`, isolated temp userData): [`2026-12-08T10-18-35-872Z-win32-x64-packaged-creator-studio-ui/`](./2026-12-08T10-18-35-872Z-win32-x64-packaged-creator-studio-ui/) (`ok: true`, `controlCenterReady: true`, `dashboardFlowOk: true`, `importOk: true`, `importedActionId: "action-5ca07a8b"`, `errors: []`).

This fixture-mode archive verifies the full packaged desktop Control Center -> Creator Studio Dashboard -> `import-approved-action` bridge/job handoff and trigger proposal submission without invoking paid model providers.
