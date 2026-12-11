# OpenPet Packaged Runtime Smoke Runbook

Generated: 2026-12-11T19:29:00.491Z
Report: `docs/release-evidence/packaged-runtime/2026-12-12T-current-main-988be2f4/darwin-arm64/packaged-runtime-smoke-report.json`

## Scope

Use this runbook only during a real packaged macOS or Windows validation run. This file does not prove runtime success by itself; readiness requires the JSON report to pass validation after every required check has real evidence.

## Artifact Under Test

- Declared source baseline: main@988be2f4cac3981a90c8ebe4b14682af1e1d5f7b
- Version: 1.0.1
- App path: <fill during packaged runtime validation>
- Installer: <fill during packaged runtime validation>
- ZIP: <fill during packaged runtime validation>
- Signed: false
- Signature status: NotChecked

## Linked Evidence

- Desktop picker smoke report: <fill during packaged runtime validation>
- Desktop picker smoke runbook: <fill during packaged runtime validation>
- Screenshots: <fill during packaged runtime validation>
- Recordings: <fill during packaged runtime validation>

Source identity records the declared acceptance baseline only. Before marking checks pass, verify the artifact build record against that commit. Generate a new pending report for a different artifact or source; never carry observations across builds.

## Required Checks

| Check ID | What To Prove | Evidence Guidance | Fill Command |
|----------|---------------|-------------------|--------------|
| `packaged-launch` | Packaged OpenPet launches and stays running | Record the packaged app path, launch command or user action, app version, and that the process stays running. | `npm run update-packaged-runtime-smoke-report -- docs/release-evidence/packaged-runtime/2026-12-12T-current-main-988be2f4/darwin-arm64/packaged-runtime-smoke-report.json --check packaged-launch --status pass --evidence "<real evidence>"` |
| `pet-window-created` | Pet BrowserWindow is created from the packaged app | Record Electron window evidence such as a screenshot, screen recording, or runtime log showing the pet window exists. | `npm run update-packaged-runtime-smoke-report -- docs/release-evidence/packaged-runtime/2026-12-12T-current-main-988be2f4/darwin-arm64/packaged-runtime-smoke-report.json --check pet-window-created --status pass --evidence "<real evidence>"` |
| `transparent-background` | Pet window transparent background renders correctly | Attach a screenshot showing desktop content visible around the pet sprite without an opaque window rectangle. | `npm run update-packaged-runtime-smoke-report -- docs/release-evidence/packaged-runtime/2026-12-12T-current-main-988be2f4/darwin-arm64/packaged-runtime-smoke-report.json --check transparent-background --status pass --evidence "<real evidence>"` |
| `sprite-visible` | Pet sprite is visible and not fully transparent | Attach a screenshot or pixel observation showing the pet sprite is visible and not fully transparent. | `npm run update-packaged-runtime-smoke-report -- docs/release-evidence/packaged-runtime/2026-12-12T-current-main-988be2f4/darwin-arm64/packaged-runtime-smoke-report.json --check sprite-visible --status pass --evidence "<real evidence>"` |
| `speech-bubble-rendered` | Floating BubbleChatWindow renders and the old inline bubble stays hidden | Trigger a say event and record that the floating BubbleChatWindow appears while the old inline pet bubble stays hidden. | `npm run update-packaged-runtime-smoke-report -- docs/release-evidence/packaged-runtime/2026-12-12T-current-main-988be2f4/darwin-arm64/packaged-runtime-smoke-report.json --check speech-bubble-rendered --status pass --evidence "<real evidence>"` |
| `default-action-playback` | Default action plays in the packaged renderer | Trigger the default action and record animation playback from the packaged renderer. | `npm run update-packaged-runtime-smoke-report -- docs/release-evidence/packaged-runtime/2026-12-12T-current-main-988be2f4/darwin-arm64/packaged-runtime-smoke-report.json --check default-action-playback --status pass --evidence "<real evidence>"` |
| `pack-switch-legacy-cat` | Built-in pet pack legacy-cat can be activated and rendered | Activate legacy-cat and record that it renders with a visible sprite and working default action. | `npm run update-packaged-runtime-smoke-report -- docs/release-evidence/packaged-runtime/2026-12-12T-current-main-988be2f4/darwin-arm64/packaged-runtime-smoke-report.json --check pack-switch-legacy-cat --status pass --evidence "<real evidence>"` |
| `pack-switch-doro` | Built-in pet pack doro can be activated and rendered | Activate doro and record that it renders with a visible sprite and working default action. | `npm run update-packaged-runtime-smoke-report -- docs/release-evidence/packaged-runtime/2026-12-12T-current-main-988be2f4/darwin-arm64/packaged-runtime-smoke-report.json --check pack-switch-doro --status pass --evidence "<real evidence>"` |
| `pack-switch-duodong` | Built-in pet pack duodong can be activated and rendered | Activate duodong and record that it renders with a visible sprite and working default action. | `npm run update-packaged-runtime-smoke-report -- docs/release-evidence/packaged-runtime/2026-12-12T-current-main-988be2f4/darwin-arm64/packaged-runtime-smoke-report.json --check pack-switch-duodong --status pass --evidence "<real evidence>"` |
| `pack-switch-chispa` | Built-in pet pack chispa can be activated and rendered | Activate chispa and record that it renders with a visible sprite and working default action. | `npm run update-packaged-runtime-smoke-report -- docs/release-evidence/packaged-runtime/2026-12-12T-current-main-988be2f4/darwin-arm64/packaged-runtime-smoke-report.json --check pack-switch-chispa --status pass --evidence "<real evidence>"` |
| `plugin-picker-evidence-linked` | Plugin package native picker smoke evidence is linked | Link the paired desktop picker smoke report or direct evidence for plugin zip picker cancel and review paths. | `npm run update-packaged-runtime-smoke-report -- docs/release-evidence/packaged-runtime/2026-12-12T-current-main-988be2f4/darwin-arm64/packaged-runtime-smoke-report.json --check plugin-picker-evidence-linked --status pass --evidence "<real evidence>"` |
| `pet-picker-evidence-linked` | Pet pack native picker smoke evidence is linked | Link the paired desktop picker smoke report or direct evidence for pet pack picker cancel and import paths. | `npm run update-packaged-runtime-smoke-report -- docs/release-evidence/packaged-runtime/2026-12-12T-current-main-988be2f4/darwin-arm64/packaged-runtime-smoke-report.json --check pet-picker-evidence-linked --status pass --evidence "<real evidence>"` |
| `invalid-package-feedback` | Invalid plugin or pet package shows a visible error | Record a visible error when selecting an invalid plugin or pet package. | `npm run update-packaged-runtime-smoke-report -- docs/release-evidence/packaged-runtime/2026-12-12T-current-main-988be2f4/darwin-arm64/packaged-runtime-smoke-report.json --check invalid-package-feedback --status pass --evidence "<real evidence>"` |
| `state-after-runtime-smoke` | State remains consistent after packaged runtime smoke checks | Restart or refresh the packaged app and record that active pack, plugin enablement, settings, and Local HTTP default-off state remain consistent. | `npm run update-packaged-runtime-smoke-report -- docs/release-evidence/packaged-runtime/2026-12-12T-current-main-988be2f4/darwin-arm64/packaged-runtime-smoke-report.json --check state-after-runtime-smoke --status pass --evidence "<real evidence>"` |

## Validate Readiness

Run these commands only after every check has real evidence. Runtime/picker evidence and signature integrity are separate gates. Signature integrity does not establish Gatekeeper, SmartScreen, notarization, or publisher trust.

```bash
npm run validate-packaged-runtime-smoke-report -- docs/release-evidence/packaged-runtime/2026-12-12T-current-main-988be2f4/darwin-arm64/packaged-runtime-smoke-report.json --require-source-identity
npm run update-packaged-runtime-smoke-report -- docs/release-evidence/packaged-runtime/2026-12-12T-current-main-988be2f4/darwin-arm64/packaged-runtime-smoke-report.json --validate-ready --require-source-identity
npm run validate-packaged-runtime-smoke-report -- docs/release-evidence/packaged-runtime/2026-12-12T-current-main-988be2f4/darwin-arm64/packaged-runtime-smoke-report.json --require-signature-integrity --require-source-identity
npm run update-packaged-runtime-smoke-report -- docs/release-evidence/packaged-runtime/2026-12-12T-current-main-988be2f4/darwin-arm64/packaged-runtime-smoke-report.json --validate-ready --require-signature-integrity --require-source-identity
```

Do not mark packaged runtime smoke ready while any check is pending, blocked, failed, or missing evidence.
