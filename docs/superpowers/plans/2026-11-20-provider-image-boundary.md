# Provider Image Boundary Implementation Plan

> **For agentic workers:** Use executing-plans in the current session. Preserve other worktree changes; do not delegate.

**Goal:** Separate Provider image dispatch and model fallback policy from the Host orchestration module without changing generation behavior.

**Architecture:** Create one focused module that owns the image-generation bridge request, verified fallback model selection, model-specific prompt variants, safe output filtering and bounded attempt evidence. Host orchestration retains prompt compilation, candidate lifecycle, image processing, video orchestration and run state, importing the shared Provider boundary.

**Tech Stack:** CommonJS JavaScript, Node native tests, existing bridge contract.

## Global Constraints

- Preserve unrelated uncommitted files and changes.
- Do not modify `cat_anime/` or invoke paid generation.
- Keep video-model output policy and existing model fallback semantics unchanged.
- UTF-8 without BOM.

---

### Task 1: Extract Provider image boundary

**Files:** Create `examples/plugins/creator-studio/lib/provider-image-generation.js`; modify `examples/plugins/creator-studio/lib/host-model-bridge.js`.

- [x] Move `callHostImageGenerate`, `generateWithModelFallback`, output existence filtering, model normalization/fallback selection, prompt-constraint normalization, reference-role and attempt evidence helpers into the focused module.
- [x] Import and use the module functions in Host orchestration while retaining current `__testInternals` aliases for compatibility.
- [x] Verify no remaining duplicate definitions or policy ownership in `host-model-bridge.js`.

### Task 2: Verify contract and document ownership

**Files:** Modify `tests/examples/creator-studio-host-model-bridge.test.js`; update `docs/pet-generation-review.md`, `docs/superpowers/plans/2026-11-20-provider-image-boundary.md`.

- [x] Keep existing fallback tests and add direct module coverage for allowlisted model selection, model-matched prompts/constraints, a single Host call, sanitized attempt evidence and existing-output filtering.
- [x] Run Host bridge, anchor-generation, action-candidate and canonical generation tests; then Backend, syntax/type/build, API and documentation checks.
- [x] Record counts and limitations without claiming live Provider validation. Keep changes uncommitted.
