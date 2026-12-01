# Matte fringe and action scale implementation plan

Execute inline, preserving the existing feature worktree changes.

**Goal:** Remove reproducible red matte fringes without deleting authored colors, and align native action size with idle.

**Architecture:** Keep color protection in chroma policy, edge cleanup in the existing matte pipeline, and geometric placement in the stabilizer. Retained video conversion remains independent of artistic scoring. Do not alter other installed actions or accepted generation evidence.

## Tasks

- [x] Reproduce a compressed red boundary beside a pink subject and an authored red accessory. Add failing tests before changing cleanup.
- [x] Use reference color protection at the transparency boundary, clear absent matte to alpha, and apply cleanup before normalization as well as after resampling.
- [x] Reproduce a fixed-anchor action whose source size differs from idle. Align one sequence-wide transform to its first neutral frame, preserving articulation and avoiding per-frame zoom.
- [x] Invalidate derived native playback caches when processing policy changes; include motion policy in the fingerprint.
- [x] Run matte, stabilizer, native export, recovery and import regressions; inspect rebuilt retained-video frames. Preserve source videos and old installed pack.
- [x] Record actual verification and remaining visual limitations in the existing generation review.

## Verification and remaining limitation

Focused regressions: 172 passed. An isolated Electron run loaded the three rebuilt 120-frame actions, used equal display scaling, moved the window upward 60px and returned exactly to its original position without page errors. Final previews and receipts are retained in the whale-maid evidence directory. This does not validate the old jump's body rotation or the failed clip's later source-size drift; those remain visible in the retained source and were not installed into the user's current pack.

## Evidence at start

- `origin/main` fetched at `8e7051d0`, included in feature HEAD `5f774205`.
- Existing matte/native tests: 30 passed, but no compressed red-with-skin case.
- Retained-video reconstruction reproduces red edge residue in idle; selected failed action is 158–170px tall against idle 158–161px.
- Existing installed jumping/failed compact sprites still contain opaque green rectangles. Rebuilding from retained source videos removes those rectangles without another Provider call.
- Any generated previews remain isolated until verified. No new downloads or model requests are necessary.

## Continuation on 2026-11-25

- [x] Add red/blue mixture and enclosed dark-red regressions, protect the complete authored palette, and verify real retained-video conversion.
- [x] Correct zoom on the failed action's small head tilt using existing fixed-height placement; preserve articulated waving behavior.
- [x] Advance the derived playback fingerprint to revision 11.
- [x] Reproduce and delete main's duplicate `ai.host.result` schema; verify unique bridge types, init parsing and real Backend readiness.
- [x] Full Node verification: 4,266 passed, zero failed, one existing skip. Control Center: 86 passed. Syntax/type/build and API contract pass.
- [x] Restore the missing task receipt only after matching the retained original replay request/response and immutable execution inputs. GET recovery confirms terminal attachment failure.
- [x] Observe the replacement jumping job and resume its captured Muse task through the official recovery path. The new task terminated with `upstream_attachment_broken`: the upstream chat message was delivered but its attachment never entered generation context within 25 seconds. Recovery confirmed the terminal result; no video was produced. Do not install the older rotated jump.

Evidence is retained in the whale-maid root as `blend-scale-replay-v11-final.json`, its preview, `blend-scale-desktop-verification.json`, `blend-scale-restored-original-task.json`, `blend-scale-jump-new-attempt-job-latest.json`, `blend-scale-jump-resume-existing-task-job-2-latest.json`, and `blend-scale-jump-terminal-audit.json`. The intermediate conversion was individually removed after confirming its path/owner and final replacement (19,187,215 logical bytes). Source videos and current installed pack remain. The replacement's persisted task receipt allowed safe task recovery without another video POST; Muse then returned the terminal attachment failure. The user pack was not changed.
