# Creator Studio Example Extension

Creator Studio is OpenPet's hybrid extension for drafting, generating, reviewing, and importing pet characters and actions. The extension owns bounded task, prompt, artifact, QA, and dashboard workflows; the host owns Provider credentials, model calls, output writes, final imports, activation, and trigger-proposal persistence.

The current character/action contract, one-image Provider rule, Codex Pet atlas layout, directional mirror policy, quality-governance profiles, repair scopes, QA gates, and claim boundaries are defined only in [`docs/pet-character-generation.md`](../../../docs/pet-character-generation.md).

## Hatch Pet Agent Phase 1

Phase 1 adds host-owned Hatch Pet Agent settings and text-only shadow decisions beside Creator Studio. It is disabled by default and runtime execution is fixed to `shadow`: suggestions may be persisted under `runs/<runId>/agent/` and shown as sanitized diagnostics, but they are never passed into Creator Studio commands. A shadow failure does not block the fixed workflow.

The agent can follow the saved chat Provider/model or use a dedicated model and host-owned secret. Follow-chat does not reuse ordinary pet-chat conversations, memory, behavior state, or prompts. The same resolved model is intended for later planning and evaluation roles, but Phase 1 performs planning only, sends no images, and does not evaluate art.

Phase 1 does not change image Provider selection, prompts, retries, QA, approval, import, activation, or Provider art-readiness rules. Its budget and identity-checkpoint settings are future bounded-execution inputs, not Phase 1 execution controls. The implementation remains **implemented but unverified** pending [`docs/superpowers/plans/2026-07-15-hatch-pet-agent-phase1-test-handoff.md`](../../../docs/superpowers/plans/2026-07-15-hatch-pet-agent-phase1-test-handoff.md); it adds no Provider approval or `production-art-ready` claim.

## Backends

- `fixture` creates deterministic local output for development and UI regression tests.
- `provider` uses the host-owned image-generation bridge.
- Legacy `cloud` and `local` values normalize to `provider`.

Missing host settings or bridge access fails explicitly. Creator Studio never silently falls back from a Provider run to fixture output.

Fixture output and compatibility fallbacks are not official-quality or production art. Provider success and deterministic QA also do not replace human visual review.

## Commands

- `draft-task`: create a structured generation task from a user request.
- `answer-question`: provide a bounded missing task answer.
- `confirm-task`: freeze the task before generation.
- `run-step`: generate the canonical identity and default `idle` action for a full-pet run, or generate a single-action output.
- `retry-action`: generate, replace, or iterate one supported full-pet action while retaining other hash-valid actions. `running-right` also updates its derived left mirror.
- `retry-identity`: archive prior evidence, invalidate the generated identity and all action checkpoints, and run a full regeneration.
- `approve-run`: mark a reviewable run approved.
- `import-approved-pet`: inspect and import an approved pet package through the host bridge.
- `import-approved-action`: import approved action frames and submit the trigger proposal to the host inbox.
- `export-bundle`: return an approved/imported run's bundle details after current full-pet QA, exact-run file ownership and any published package hash are verified. Explicit run IDs use the same checks as inferred selection. When all published actions have retained video sources, export and `import-approved-pet` default to `openpet-video-native-v1`: up to 120 chronological frames per action, original clip duration, multi-row atlases and native window movement for directional running/jumping. Builds reuse the retained videos and cache hash-bound playback assets across export and import; per-action decode/matte working files are removed after final atlas publication. Video appearance is never evaluated. Use `payload.playbackFormat: "codex-atlas-v1"` for the compact compatible `.codex-pet.zip`; image-only and mixed-source runs keep that compatibility format.
  Optional video actions begin from the hash-verified default `idle` checkpoint; initial idle begins from the canonical. Native conversion matches each action's body height to idle and eases entry and exit back to the idle pose. Left-running mirrors the gait while keeping the asymmetric idle markings in their original orientation. Frame count, total duration and middle frames are preserved. Native jumps additionally retain the original root trajectory through the performance. Playback cache version 9 rebuilds older exports from retained videos.
  Matting shares the verified idle identity reference with legacy actions that lack a per-action reference. Reference-protected enclosed-key removal and channel spill cleanup cover compressed outlines and final resampling fringes; an authored green character disables global spill cleanup, and source alpha stays authored. Reference color protection also applies before edge traversal, including faint green details and teal within the broad key tolerance. Conflicting colors narrow background removal; exact key/foreground collisions are kept. New videos choose green, blue or red automatically from identity and action-start palettes, use that color in first frames, prompts and matting, and retain an immutable, deduplicated union palette before dispatch. The same palette protects action accessories during processing, paid-task recovery, processor migration and native export. Each sequence scans its reference once. Old paid tasks retain their original background and reference binding. Native playback cache version 9 rebuilds older matte and idle-transition assets from retained videos.

## Runtime And Review

Runs live under `OPENPET_DATA_DIR/runs`. The loopback-only dashboard exposes data-relative preview URLs and sanitized review state rather than raw filesystem paths. Approval is invalidated when generated files no longer match their QA hashes.

Use the dashboard for task details, contact sheets, animated previews, repair, approval, and import handoff. Use the host smoke commands listed in the canonical generation document when Provider-path behavior or support claims change.

Scoped repair is also available through the loopback service:

```text
POST /api/runs/:runId/actions/:actionId/retry
POST /api/runs/:runId/identity/retry
```

`running-left` is derived from `running-right` and cannot be retried independently. Repair stops at review-required or failed state and never auto-approves or imports the result. Prior active evidence is archived under `runs/<runId>/repairs/`.

## Quality Governance

The default profile is `pet-generation-default-v1`. Prompts use bounded guidance from the active human-example dataset; profile evidence is recorded in reference boards, Provider stages, keyframe QA, row QA, and atlas QA. The default empty human-example registry adds no prompt guidance.

Registry locations:

```text
quality/pet-generation-human-examples.json
quality/provider-art-approvals.json
```

Optional development overrides are `OPENPET_PET_HUMAN_EXAMPLES_PATH`, `OPENPET_PET_QUALITY_PROFILE_PATH`, and `OPENPET_PROVIDER_ART_APPROVALS_PATH`. Registries and profiles fail closed on malformed records, unsafe paths, duplicate identities, unsupported values, or dataset mismatches.

Provider support claims are structured as `technical-chain-ready` or `production-art-ready`. Production-art readiness requires a human-approved exact match for the current Provider, every successful generation model, the active quality profile, and the loaded human-review dataset. It does not approve an individual run or bypass deterministic QA, visual review, import, or activation gates. The shipped approval registry is empty, so this development branch must be described as implemented but unverified and technical-chain-ready only.

## Video Action V0

The video branch has separate contracts for the registered action driver, Provider request, and returned artifact. `video-matte-pipeline.js` accepts decoded frame files from a runner, removes edge-connected solid-color background pixels and reference-guarded enclosed chroma regions, applies bounded despill, normalizes frames with the declared action anchor, and writes normalized frames, a sprite sheet, and a hash-bearing sidecar. The runner protocol coalesces concurrent duplicate request IDs and only retries explicitly retryable failures before a paid task is known. When a supported Grok video model or `muse-video` and a Host-managed key are configured, Creator uses this video action route; without that configuration it keeps the legacy image-sheet route. A Provider video and a technically valid mask still do not by themselves constitute human-reviewed production art approval.

See the [Muse prompt and API contract](../../../docs/muse-video-api-contract.md) for exact wire fields, the suggested server tool prompt, current `muse-i2v` phase timing and repair feedback, task receipts, per-candidate execution manifests and remaining recovery limits. Failed local video processing retains task identity, prompt, first frame and raw video evidence. Video diversity replacement requires an actual duplicate; technical failures feed the bounded repair directly.

### Mango API video adapter

`video-provider-capabilities.js` and `grok-video-provider.js` provide the isolated Mango API adapter for the deployed Grok video family and exact `muse-video` model. Model discovery reads the OpenAI-compatible `/models` response and recognizes the compatible `grok-imagine-video` family dynamically; the latest 2026-11-05 live catalog advertises `grok-imagine-video` and `grok-imagine-video-1.5`, while the previously observed `grok-imagine-video-1.5-preview` ID remains adapter-compatible but is not shown unless the Provider returns it. The `muse-video` model is recognized explicitly; unrelated video IDs remain excluded until a compatible adapter exists. Generation submits to `/videos` (the deployed compatibility layer expects a first-frame reference as `image_url`), while Muse uses only `images: [dataURL]` with an explicit `duration` in seconds (minimum 6; shorter action plans are expanded to 6). The inspected Muse compatibility service forwards prompts to a general web agent: the model name does not select or prove a dedicated generative-video model. Keep native image-to-video instructions concise and refuse static-image transform substitutes; review the actual motion before acceptance. It polls `/videos/:id`, downloads `/videos/:id/content`, and writes a run-owned file with a SHA-256 digest. The adapter accepts a canonical image as a runtime data URL or local reference path and supports cancellation, bounded polling, timeout, and output-size limits.

The Mango API base URL and API key are runtime configuration. The key must come from Host/Backend secret storage or an injected process environment; it must never be committed, sent to the renderer, written to sidecars, or included in error details. This adapter is provider-path code and does not by itself claim that the generated action passed the existing visual quality gates.
