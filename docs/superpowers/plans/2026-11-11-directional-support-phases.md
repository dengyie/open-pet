# Directional Support Phases Implementation Plan

> **For agentic workers:** Execute inline using evidence-driven-bugfix. This is a continuation in the existing isolated feature worktree; do not dispatch subagents or change accepted checkpoints.

**Goal:** Make the eight-frame gait specify support, swing clearance and exchanged limb roles for both biped and quadruped sources.

**Architecture:** A bounded phase table defines two alternating support groups and foot placement. The Host uses its rendered frame plan for image generation, individual review and final review. Each beat defines which original limbs belong to each group, so an evaluator can interpret the beat without relying on an omitted global prompt. Preserve the planner registry and plan hash; only directional processor bindings change.

**Tech Stack:** CommonJS, Node native tests, existing image-sheet and Vision pipeline.

## Global Constraints

- Existing branch `codex/running-rig-readability`; preserve all unrelated edits.
- Do not modify isolated source during an active Job/reservation.
- Preserve five accepted checkpoints and30 frame hashes, canonical and cumulative ledger.
- Keep eight frames, original anatomy, locked root and original art/technical/final gates.
- Every evaluator frame intent must remain within400 characters.
- No paid trial until fresh local verification, preservation check and preflight.

### Task 1: Support schedule and regression

**Files:** create `examples/plugins/creator-studio/lib/directional-gait-plan.js`; create `tests/examples/creator-studio-directional-gait-plan.test.js`; modify Host directional plan integration and existing quality-first Host tests.

**Interface:** `createDirectionalGaitPlan({facing})` returns immutable `{phases, framePlan}` with eight phases. Each phase exposes named `near` and `far` groups with `position` and `grounded`; quadrupeds map near to near fore/far hind and far to far fore/near hind. Bipeds retain their original near/far feet.

- [x] Reproduce missing per-beat anatomy mapping in a failing Host regression.
- [x] Test full-cycle support exchange, swing clearance during passing, planted support height, immutable schedule, both directions and240-character image limit. Initial longer intents exposed truncation at this boundary; compact206–220-character beats remain identical in generation and review.
- [x] Implement table and Host use; scope image directional8→9 and video directional17→18 bindings; preserve all other versions.
- [x] Run phase/Host/prompt/anchor/runner/orchestrator and video regressions134/134; syntax/typecheck/build/docs/diff pass.

### Task 2: Real verification

- [x] Check prior Jobs terminal, no reservations, accepted checkpoint/frame hashes and ledger baseline191/1/141 with caps400/34/400.
- [x] Back up and install exact verified Host/module sources in the isolated plugin; save hashes and baseline in `directional-support-resume-baseline.json`.
- [ ] Fresh image/Vision preflight and one directional retry using a discovered working image-edit route. Follow to terminal and retain failures as failures.
- [ ] Verify the unchanged five checkpoints/30 frames; inspect actual failed cells or accepted runtime frames, final package and export when eligible.

## Evidence

- `image-right-25-terminal.json`: candidate3 identity90/style91/readability69/crossFrame82/overall79, major unreadable frames3/5/7. Other candidates hit503; no right or left checkpoint accepted.
- Retained raw sheet `candidate-archives/action-running-right/2026-11-11T14-33-32.164Z/candidate-3/artifacts/003-0001.png` does not clearly separate all four locomotion limbs or exchange support at the halfway point.
- `continuation-budget-400-settled.json`: original five accepted checkpoints/30 frames intact, no reservations, model restored to2, isolated ready/resident. Image1.5 is unavailable (`no_available_channel`), not a valid next route.
