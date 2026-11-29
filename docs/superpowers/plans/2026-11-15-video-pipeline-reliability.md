# Video Pipeline Reliability Implementation Plan

> **For agentic workers:** Use executing-plans to implement this plan task-by-task in the existing isolated checkout. Steps use checkbox syntax for tracking.

**Goal:** Compile Muse requests against their actual six-second provider duration, preserve paid-task evidence through local failures, and direct video repairs using technical feedback.

**Architecture:** Keep runtime action contracts separate from provider execution timing. A small Muse compiler supplies deterministic, versioned phase instructions. A per-candidate execution manifest binds the prompt, first frame, runtime contract and returned video; failures retain its hash-bound artifacts. Existing quality gates remain authoritative.

**Tech Stack:** CommonJS, Node native test runner, existing Sharp/FFmpeg pipeline.

## Global Constraints

- Work in `codex/acceptance-80-full-chain`; preserve unrelated edits and all Doro acceptance evidence.
- UTF-8 without BOM; leave `cat_anime/` untouched.
- Do not change the 80-point threshold or fabricate upstream model/cost/provenance.
- Do not submit new paid video jobs for local regression verification.
- Canonical entry point: [Pet character generation](../../pet-character-generation.md). Prior experiment: [Muse Doro pipeline](2026-11-15-muse-doro-video-pipeline.md).

### Task 1: Explicit provider timing and targeted Muse feedback

**Files:** Create `examples/plugins/creator-studio/lib/muse-video-prompt.js`; modify `video-action-runner.js` beside it; test `tests/examples/creator-studio-action-video-task.test.js`.

**Interfaces:** `compileMuseVideoPrompt({ driver, characterBrief, attemptKind, failureCodes, seconds }) -> { version, seconds, text }`. Default Muse duration is 6 seconds. `buildVideoPrompt` continues returning text; Grok behavior remains unchanged.

- [x] Add failing tests: Muse bridge requests `seconds === 6`, while `providerTask.actionTask.durationMs` remains bound to the runtime driver. Work prompt assigns the first and second tap to different time windows, preserves holder roles, and returns to neutral. Style/clipping/seam failures produce distinct repair instructions.
- [x] Run `node --test tests/examples/creator-studio-action-video-task.test.js` and record the new failures.
- [x] Extract the existing Muse branch into the compiler. Add bounded timed phase instructions over `[0, seconds]`; replace generic-only repairs with deduplicated known-code corrections. Preserve reference-text bounds and native-tool rules. Raise the tested prompt budget only enough to retain concrete timing and feedback.
- [x] Re-run the same file and confirm passing tests.

### Task 2: Preserve paid task identity and local failure evidence

**Files:** Create `examples/plugins/creator-studio/lib/video-execution-evidence.js`; modify `video-action-runner.js`, `grok-video-provider.js`, `host-model-bridge.js`, `quality-first-action-runner.js`; test the existing corresponding test files.

**Interfaces:** `createVideoExecutionEvidence({ dataDir, relativeDir, request, providerTask, providerReference, promptVersion })` returns `{ update, snapshot }`. `snapshot()` returns `{ artifacts, promptRelativePath, rawVideoPath }`; `update` atomically replaces the manifest. `attachVideoFailureEvidence(error, { taskId, evidence })` attaches only project-owned evidence, marks local errors non-retryable, and retains the upstream task ID.

- [x] Add failing tests for decode/matte rejection after a successful paid response. Assert one bridge call, retained task ID, real video SHA, exact prompt SHA, first-frame SHA, failed manifest stage/code and no credentials/data URL in the manifest. Add an invalid content-envelope case that retains task ID and forbids resubmission.
- [x] Run `node --test tests/examples/creator-studio-action-video-task.test.js tests/examples/grok-video-provider.test.js` and confirm failures.
- [x] Write a manifest before dispatch using an allowlist of request fields. Record `prepared`, `downloaded`, `completed` or `failed`, actual provider seconds separately from runtime duration, and actual raw file SHA. Persist exact prompt as a separate local artifact. Guard occupied evidence paths before dispatch.
- [x] Bind exceptions after provider acceptance to task ID. Carry artifacts through failed-candidate persistence and host artifact rendering failures. Wrap provider content validation/write failures so task identity survives without copying signed URLs into evidence.
- [x] Re-run affected tests, including `creator-studio-host-model-bridge-quality-first.test.js` and `creator-studio-quality-first-action-runner.test.js`.

### Task 3: Stop treating technical video failures as duplicate candidates

**Files:** Modify `quality-first-action-runner.js` and its host context; test `tests/examples/creator-studio-quality-first-action-runner.test.js`.

**Interfaces:** `context.generationKind === 'video'` enables video dispatch policy. Existing image policy remains unchanged.

- [x] Add failing test: two video clipping failures produce `initial, initial, repair`, and the repair receives `video_source_clipped`. A genuine duplicate pair still receives a duplicate replacement.
- [x] Run the test file; verify the new policy test fails.
- [x] Collect technical generation errors into repair feedback. For video jobs, issue duplicate replacement only when an actual duplicate exists. Preserve normal two-candidate quality comparison and bounded repair.
- [x] Re-run action-runner and backend/host integration tests.

### Task 4: Operator contract and fresh verification

**Files:** Add `docs/muse-video-api-contract.md`; link it from `docs/pet-character-generation.md` and Creator README. This plan links back to the canonical document above.

- [x] Document actual current request, suggested Muse tool-execution prompt, and proposed server guarantees: idempotency, resumable task reads, declared versus actual capabilities, durable content, structured errors and explicit billing status. Label proposals as proposals.
- [x] Document manifest lifecycle, compiler version, sparse-sampling limits and local-versus-upstream failure handling. Keep Doro current 3/9 acceptance status explicit.
- [x] Run affected Node suites, `npm run check:syntax`, `npm run build:control-center` if available, `npm run check:docs-drift` and applicable API contract checks. Inspect diffs for secret leakage and accidental changes.
- [x] Record counts and limitations; no commit, deployment or paid generation is needed for this iteration.

## Execution record

Implemented inline in the existing feature checkout. No commit, push, deployment or new paid generation was performed.

- Red baseline: 134 passed, eight new cases failed (`/tmp/openpet-video-reliability-red.log`). Additional receipt and cancellation cases failed before their fixes.
- Green: 297/297 focused Node tests (`/tmp/openpet-video-reliability-final-tests.log`).
- Retained-source replay: `/Users/mango/.codex/visualizations/2026/11/08/01a1bbc5-f32d-75b2-87bb-5624f5fdbd91/doro-2026-11-13/muse-pipeline-reliability-20261115/replay-1794732890379/summary.json`; zero paid calls, one technical success and one source-clipping rejection, accepted checkpoint hash unchanged.
- Exact prompt and conditioning bytes, runtime request hash, provider duration, decoder/processed source-index mapping, raw bytes, sidecar and accepted-task receipt are retained as applicable. Unknown historical IDs and costs remain unknown.
- Provider receipt was added immediately after acceptance, including the completed-response cancellation race. No automatic upstream recovery endpoint was invented.
- Server API capabilities remain proposals. New prompt effectiveness on live art remains unmeasured; sparse dense-audit improvements remain future work.
