# OpenPet 2.0 Architecture Plan — Dual-Track Live2D & 2D Skeleton/Spine Core Pipeline

> Date: 2026-12-15
> Branch baseline: `main@74738215d5ac45d0f36f7c87c1cc34eba09324de`
> Canonical Engineering Spec: [`2026-12-15-openpet-2.0-live2d-skeleton-dev-spec.md`](../specs/2026-12-15-openpet-2.0-live2d-skeleton-dev-spec.md)
> Scope: Architecture contract and multi-wave execution roadmap for adding parametric 2D Live2D and 2D Skeleton/Spine dimensions alongside the existing video-to-sprite and image-sheet modes.

---

## 1. Strategic Architecture & Render Modes

OpenPet evolves from a single frame-sequence (`sprite-atlas`) pet model into a unified **multi-modal pet runtime + Creator factory** with four first-class `renderMode` targets defined in `pet.json` (`schemaVersion: 2`, while remaining 100% backward-compatible with `schemaVersion: 1`):

| `renderMode` | Primary Use Case | Assets & Format | License Boundary |
|---|---|---|---|
| `sprite-atlas` *(default v1)* | Existing frame-sheet & video-model pets (`Muse/Grok -> Video-to-Sprite`, legacy `cat_anime`) | Atlas/sprite PNGs + `frameWidth`/`frameHeight`/`frameCount` | MIT |
| `live2d-open` *(OpenPet core default)* | Quality-first AI-generated interactive Live2D-style desktop pets (gaze tracking, blinking, breath, hair/ear/tail spring physics, lip-sync, mood expressions) | `rig.json` (`openpet-rig-v1`) + semantic `layers/*.png` + `preview.png` | 100% MIT (zero proprietary SDK lock-in) |
| `skeleton-spine` | Full-body locomotion (walking, directional running, jumping, waving), IK limb control, bone+mesh deformation | `rig.json` (`openpet-rig-v1`) OR Spine 3.8–4.2 `.json` + `.atlas` + page PNGs imported cleanly into OpenRig | 100% MIT / Apache-2.0 compatible (no proprietary Esoteric runtime required) |
| `live2d-cubism` *(Track 2 community ecosystem)* | Importing standard community Live2D models (`.model3.json` + `.moc3` + textures/motions/expressions) | Standard Cubism 2.1–5 `.model3.json` + parameter/expression/motion maps | Host adapters are MIT; proprietary `live2dcubismcore.min.js` is user-supplied at runtime (`BYO Core`) and never bundled in OSS repo |

### Licensing Isolation Guarantees
1. **No proprietary SDK redistribution**: OpenPet never commits or redistributes `live2dcubismcore.min.js` or Esoteric `spine-runtimes` binaries/sources.
2. **MIT OpenRig Core (`openpet-rig-v1`)**: Both `live2d-open` and `skeleton-spine` target OpenPet's transparent JSON rig specification, deterministic headless QA rasterizer, and WebGL2/Canvas2D stage renderer.
3. **Spine JSON Interop**: `packages/shared/runtime/rig/spine-importer.cjs` imports standard Spine `.json` + `.atlas` (3.8–4.2) directly into `openpet-rig-v1` with a structured compatibility `interopReport`.
4. **External `.moc3` Export Plugin (Phase 3)**: Any GPL-3.0 converter (such as `psd2live` CLI/MCP) remains strictly external/process-isolated as an optional export plugin, never linked into OpenPet's MIT codebase.

---

## 2. Single-Image → Layer Decomposition → Auto-Rig Pipeline

Image quality and motion quality take priority over rigid hardware assumptions:

```text
User Portrait / Prompt
  ├── Video Mode (`sprite-atlas`): existing Muse/Grok Video-to-Sprite pipeline (120-frame native playback)
  └── Rig Mode (`live2d-rig` or `skeleton-spine`):
        │
        ▼ 1. Multi-Backend Semantic Layer Decomposition
        ├── see-through-http   : Local RTX / Colab A100/L4 See-Through worker (<=23 depth-ordered inpainted layers)
        ├── api-multiscale     : Cloud VLM landmark JSON + single-hop multi-scale part generation + cutout
        ├── hybrid-quality     : See-Through base layers + API expression/open-mouth/eye-state refinement
        ├── psd-import         : User layered PSD binary (8-bit RGBA raw/RLE) or PNG layer folder + `layers.json`
        └── fixture            : Offline stylized mascot layers for CI & deterministic QA verification
        │
        ▼ 2. Auto-Rigger (`packages/shared/runtime/rig/auto-rigger.cjs`)
        ├── live2d-open        : Subdivided ArtMesh + head turn/parallax warp deformers + eye/mouth deformers + pendulum physics + hitAreas + 8 expressions/actions
        └── skeleton-spine     : Anatomical 2D bone tree + inverse-distance LBS mesh weights + 2-bone IK constraints + locomotion & companion clips (idle/walk/run/jump/wave/thinking/working/waiting/failed/success)
        │
        ▼ 3. Deterministic Headless QA (`packages/shared/runtime/rig/rig-qa.cjs`)
        │   7 Automated Gates: schema-valid, mesh-integrity, alpha-coverage, motion-distinctness, physics-stability, ik-validity, hit-areas-valid
        │   Produces `qa/report.json` + multi-pose `qa/contact-sheet.png`
        ▼
      Hash-Bound OpenPet Pet Pack v2 (`pet.json`, `rig.json`, `layers/*.png`, `preview.png`)
```

---

## 3. Desktop Multi-Backend Stage Runtime (`apps/desktop/src/stage/`)

- **Pet Shell Invariants Preserved**: Window drag, edge clamping, walking movement, bubble/chat windows, custom cursor overlay, and `sprite-atlas` DOM rendering remain intact.
- **`PetStageController` Dispatch**:
  - `sprite-atlas`: Zero change to legacy DOM sprite engine.
  - `live2d-open` / `skeleton-spine`: `OpenRigStage` renders evaluated textured triangle meshes via WebGL2 (with automatic Canvas2D fallback), running smooth breathing, blink, gaze tracking (`setLookAt`), drag impulse physics (`setPhysicsImpulse`), lip-sync envelopes (`setLipSync`), agent presentation expressions (`setExpression`), and triangle-level hit-testing (`hitTest`).
  - `live2d-cubism`: `Live2DCubismStage` adapts `window.Live2DCubismCore` / optional user Core URL when present and surfaces actionable non-fatal guidance with `preview.png` fallback when proprietary Core is absent.

---

## 4. Multi-Wave Rollout Plan (Waves 13 → 16)

For exact schemas, licensing boundaries, API DTOs, GPU worker protocols, and non-overlapping subagent file ownership, follow [`2026-12-15-openpet-2.0-live2d-skeleton-dev-spec.md`](../specs/2026-12-15-openpet-2.0-live2d-skeleton-dev-spec.md).

- **Wave 13 (Phase 1 Vertical Foundation — This Branch)**:
  - Pet Pack Schema v2 (`renderMode`, `model`, `rig` action validation) + community Live2D/Spine importer (`packages/shared/runtime/rig/pet-pack-importers.cjs`) + `ActionService` `file://` URL projection.
  - `openpet-rig-v1` schema, `rig-evaluator.js` (FK, 2-bone analytic IK, spring-damper physics, LBS + parameter deformers), Spine `.atlas`/`.json` importer, `live2d-open` & `skeleton-spine` auto-riggers, software textured-triangle rasterizer & 7-gate QA.
  - Single-image multi-backend decomposition (`psd-layer-reader.cjs` binary PSD parser/writer, `decompose-backends.cjs`, `rig-creator-orchestrator.cjs`).
  - Desktop `PetStageCanvas` + `OpenRigStage` + `Live2DCubismStage` + `PetStageController` integration + full Wave 13 local & 3-OS CI gates.
- **Wave 14 (Full-Stack Integration & Real Quality Upgrades — 4 Parallel Subagents)**:
  - **14A (Rig & Plugin)**: Upgrade `openpet-rig-v1` (`warpGrid` FFD lattice, `clippingMask`, `blendMode`, 5-vowel mouth morphs, multi-segment physics), Spine weighted mesh/rotated atlas/skin import, and Creator Studio `create-run`/`run-step`/`approve-run`/`import-approved-pet` integration for rig modes.
  - **14B (Contracts & Backend)**: Thread `creationMode` + `decomposeBackend` through `@openpet/contracts`, Backend `creator` domain, `PetPacksViewState` `renderMode`/`rigSummary` badges, and Shell-owned BYO Cubism Core & `rigWorker` settings (token in `SecretService`).
  - **14C (Desktop Stage & Audio)**: Track 2 dynamic BYO `live2dcubismcore.min.js` WebGL2 `.moc3` playback (`physics3`/`motion3`/`exp3`/`HitAreas`), `OpenRigStage` clipping masks + `fadeInMs` crossfade + RMS audio lip-sync & HitArea reactions.
  - **14D (Control Center & Web UI)**: 4-way Creation Mode selector, Decomposition Backend selector, Rig QA 7-gate/contact-sheet review, Pet Pack v2 badges, BYO Cubism Core & GPU Worker configuration panel.
- **Wave 15 (`See-through` GPU Worker Kit & Live Stage E2E — 2 Parallel Subagents)**:
  - **15A (`tools/see-through-worker/`)**: SIGGRAPH 2026 `See-through` FastAPI server, RTX 3070 8GB low-VRAM mode, Colab Pro+ A100/L4 outbound worker kit, and mock HTTP end-to-end tests.
  - **15B (`scripts/smoke-rig-stage.js`)**: Real Chromium WebGL2/Canvas2D multi-mode stage pixel/motion/hot-switch smoke and fixture verification.
- **Wave 16 (Optional External `psd2live` Export Plugin, Final Docs Sync & Rollout — 2 Parallel Subagents)**:
  - **16A (`examples/plugins/psd2live-exporter/`)**: Process-isolated external GPL-3.0 `psd2live` CLI bridge for `.moc3`/`.cmo3` export.
  - **16B (Docs & Production Cutover)**: Sync `HANDOFF.md`, `TODO.md`, `jishuwendang.md`, `pet-character-generation.md`, `project-context.json`, pass 3-OS CI, and roll out to `home-win`, `tencent-lh`, and Obsidian canonical runbooks.
