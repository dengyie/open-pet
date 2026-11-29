# Muse video channel: prompt and API contract

Updated: 2026-11-19. Canonical workflow: [Pet character generation](pet-character-generation.md). Implementation plan: [Video pipeline reliability](superpowers/plans/2026-11-15-video-pipeline-reliability.md). Real material evidence: [Doro](release-evidence/creator-workflow-host-smoke/2026-11-14-doro.md).

## Current request, as implemented

OpenPet submits `POST /v1/videos`, polls `GET /v1/videos/:id` and reads `GET /v1/videos/:id/content`. The Muse adapter sends:

```json
{
  "model": "muse-video",
  "prompt": "Native image-to-video (I2V) only. Animate first-frame character: ...",
  "images": ["data:image/png;base64,<first-frame bytes>"],
  "duration": 6,
  "aspect_ratio": "16:9",
  "resolution": "720p"
}
```

`images` is the only first-frame field for this channel. Do not combine it with `image`, `image_url` or `input_reference`. `duration` is in seconds; the adapter enforces a minimum of 6. Provider output is 1280×720 conditioning/video space; runtime sprites use a separate 512×512 normalization space. Six seconds of source footage is sampled into the registered action's frame count and runtime FPS; runtime duration is intentionally different from provider duration. Runtime conversion applies no fixed artistic-motion or jump-height cap.

Video-model results follow direct-use policy: the first technically processable result is adopted without visual scoring, similarity comparison, readability veto or automatic artistic repair. No model comparison runs by default. If a comparison option is added or explicitly configured, it may rank up to three model candidates as preferences only and must never reject them all. Image-source quality review and data/package integrity checks remain separate from video-art evaluation.

The inspected compatibility service delegates to a general web agent. The public `muse-video` label alone does not prove the actual downstream video model, tool invocation, reference-image conditioning or billable cost.

The current prompt compiler is [muse-video-prompt.js](../examples/plugins/creator-studio/lib/muse-video-prompt.js), version `muse-i2v-v25`. It provides bounded appearance data, action-specific instructions and time windows, an automatically selected green/blue/red backdrop shared with the first-frame image and runtime matting, native-tool requirements, and code-directed feedback only when a retry is explicitly dispatched. Earlier versions also recorded experiments based on visual review; those historical scores and thresholds no longer gate video-model results. The current pipeline converts the selected clip into runtime frames without a fixed jump-travel cap. Work timing centers the required poses on the actual six uniform decoder samples:

```text
Timing over 6s: 0-0.6s neutral contact; 0.6-1.8s lifted gap;
1.8-3s first tap; 3-4.2s lifted gap; 4.2-5.4s second tap;
5.4-6s exact neutral contact return.
```

These windows guide generation, but do not become a post-generation visual gate. Runtime conversion preserves generated motion within the available sprite-cell bounds.

## Suggested server-side tool execution prompt

This prompt is a proposal for the channel maintainer; this repository does not deploy Muse server changes.

```text
你负责执行原生图生视频任务。

1. 必须调用真实的视频生成工具。将 images[0] 原样传入该工具的
   first_frame / image 输入，不能只把图片描述写进文本提示词。
2. 将用户动作要求、动作顺序、左右肢体角色、循环要求和时间窗口完整传给
   视频工具。不要自行替换动作。duration、aspect_ratio、resolution 使用
   请求参数；不支持时明确报错，不要静默忽略。
3. 参考图决定角色外观与身体结构。保持身份、比例、肢体数量、服饰、
   画风和背景一致；按用户要求运动，固定镜头，完整入镜。
4. 只提交一次生成任务，保存下游任务 ID。等待或查询同一个任务；
   轮询超时、下载失败时不得重新创建收费任务。
5. 不得用代码动画、静态图变换、幻灯片或其他方式代替原生视频生成。
   没有可用视频工具时返回 native_video_unavailable。
6. 成功必须取得该任务生成的可下载视频附件。
   不得用文字声称成功，不得编造附件、任务 ID 或模型信息。
```

Keep this server prompt short. Pass the action prompt and the real image directly to the native tool. Repeated planning, image description or attempts to reconstruct the character consume latency and may weaken identity conditioning.

## Proposed API guarantees, in priority order

These are desired server capabilities, not claims about existing endpoints or client support.

| Priority | Guarantee | Required behavior |
| --- | --- | --- |
| P0 | Native tool and first-frame conditioning | Report actual tool/model and whether image conditioning was applied. Fail explicitly when unavailable. |
| P0 | Idempotent submission | Persist `Idempotency-Key` per account and normalized request hash. Same key/hash returns the same task; same key/different hash returns 409. Record acceptance before returning a response. |
| P0 | Durable task identity | Public task ID maps to one downstream task ID. Polling, client timeout and worker restart must not create another generation. |
| P0 | Recoverable content | Store the completed video independently of an expiring signed link. Repeated content reads return the same bytes/SHA without charging another generation. |
| P0 | Explicit billing | Return `unknown`, `estimated`, `settled` or `refunded`, with currency, gross/refund/net amounts and a ledger ID when known. Missing price must never become zero. |
| P1 | Structured failures | Return `stage`, `code`, `retryable`, `task_id`, `generation_accepted` and `safe_to_resubmit`. Separate submission rejection, ongoing task, upstream failure, content delivery and local processing. |
| P1 | Declared and actual parameters | Advertise durations, sizes, reference count, native I2V and loop controls. Completed output reports actual duration/FPS/size/model; reject unsupported values instead of silently substituting. |
| P1 | Efficient waiting | Return acceptance promptly; expose queue/generation progress, `Retry-After` or SSE/webhook support. Client polling should not occupy a new agent session each time. |
| P2 | Measured service quality | Track queue wait, generation time, download time, first-frame similarity, anatomy/identity failures, action completion, technical acceptance and cost per accepted action. |

Do not assume that adding these fields to JSON creates the guarantees. Submission deduplication needs durable server storage and downstream task recovery. Native-tool claims need real tool execution evidence. Cost fields need ledger reconciliation. An Agent system prompt cannot enforce those properties.

## Implemented local reliability boundary

Each new action-video candidate retains:

- `video/prompt.txt`: exact compiled client text, without keys or inline reference bytes;
- `video/inputs/first-frame.png`: actual conditioning image;
- `video/execution.json`: prompt version/hash, first-frame hash, runtime contract hash/duration, provider seconds, processing parameters, decoder source indexes, task ID when available and actual raw-video SHA;
- `video/raw/<action>.mp4.task.json`: minimal task ID/model receipt, written immediately after acceptance and before polling;
- `video/raw/<action>.mp4.submission.json`: Muse's secret-free normalized request digest and destination-bound idempotency key, exclusively written before POST;
- the returned raw video and existing processed/QA artifacts when available.

For submit-stage HTTP failures, OpenPet now retains the status plus a strictly formatted upstream error code and request ID when supplied by response JSON/headers. These fields pass through the Backend bridge and local execution/recovery manifests only for the original `submit` stage. Poll/content errors cannot populate them. Raw upstream bodies, credentials and arbitrary response/header values are never persisted. The diagnostics help correlate a rejection; they do not resolve an ambiguous submission or authorize replay.

The execution manifest advances through `prepared`, `downloaded`, and `completed`, or records `failed` with a code-owned processing stage/code. Muse terminal task envelopes may provide `error_code` at the top level, under `data`, or inside `error`; the OpenPet adapter normalizes all three forms before applying the bounded retry policy. `upstream_attachment_broken`, `native_video_unavailable`, `参考素材上传未确认`, `上游附件失效`, and explicit messages that an attachment never entered generation context are classified as channel-unavailable and stop creative replacement within the current command, even when Muse wraps the detail in generic `generation_failed`. This prevents a known attachment outage from being mistaken for an artistic rejection and triggering another paid candidate. A later manual retry may submit a new candidate only after the old task's failed terminal status is retained and its execution, receipt and recovery manifest are validated against the exact candidate record. The adapter/bridge/evidence allowlist preserves `providerTaskStatus` only for a poll-stage failure (`failed`, `failure`, `canceled`, `cancelled`, or `error`). Timeout, lost reads, outcome-unknown messages and missing execution evidence do not authorize replacement. `completed` means local processing finished and the output can be converted into runtime assets; it is not a visual score. Billing stays `unknown` without authoritative upstream billing data. The receipt and occupied evidence files block a new POST to the same destination. Normal Host retry can reconcile a validated accepted task through GET/poll/content only; hash-bound retained downloads may supply the original source bytes if remote content expired. Recovered bytes re-enter the same direct-use runtime conversion path. Unknown submissions without a task ID remain blocked, including the latest HTTP409; changing output destinations is not permission to replay them. See the [OpenPet review](pet-generation-review.md) and [real Doro record](release-evidence/creator-workflow-host-smoke/2026-11-14-doro.md) for the current implementation and acceptance evidence.

The 2026-11-16 retest also returned `error_code: generation_failed` with `带图消息提交状态未知` (image-message submission state unknown). OpenPet treats that explicit message, `submission_outcome_unknown`, or `Submission outcome unknown` as non-retryable `video_generation_outcome_unknown`, retaining the original task ID and stopping the action batch. Ordinary `generation_failed` with a known creative rejection keeps its bounded policy. Muse should expose a dedicated structured outcome-unknown code rather than recommending account switching for an unacknowledged submission. A terminal API failure alone does not prove that no native generation happened.

Image first-frame dependency errors (`provider_http_error`, `provider_timeout`, `provider_request_error`, `auth_failed`) now propagate unchanged through pose generation and stop the candidate batch after preserving its first failure. They do not become `video_start_frame_rejected` or trigger creative repairs. Genuine pose-quality rejection retains the existing policy.

Decode, matte and sprite-artifact failures propagate the paid task ID and hash-bound artifacts into the failed candidate record. Invalid content envelopes and content file-write failures retain the accepted task ID. Ambiguous submissions and exhausted task reads stop replacement generation. An explicit upstream terminal generation failure may enter the existing bounded candidate/repair workflow; it cannot silently replay the same action-runner POST.

Video batches retain two initial candidates. A duplicate replacement is issued only when an actual duplicate was detected; technical generation failures instead supply their error codes to the bounded repair. For two technical failures this removes one blind duplicate-replacement dispatch: three attempts rather than four, including the directed repair. Image candidate policy remains unchanged.

## Remaining quality and recovery work

The 2026-11-17 retest at06:07–06:15 Asia/Singapore used the actual Creator retry API with compiler v13 and the same first-frame hash as the preceding failed request. Muse delivered all three requested candidate videos; independent task reads confirmed `completed` with results. Each retained H.264 video is6 seconds,1280×720,24fps/144 frames and fully decodes with zero errors. This verifies delivery for these requests after the reported channel repair. The historical run recorded `video_source_clipped` during local matting and produced no checkpoint under the former acceptance workflow. Native-tool provenance is not established by delivered bytes alone. Historical unknown submissions are unchanged. See the dated evidence entry below the prior blocked audit in the [Doro record](release-evidence/creator-workflow-host-smoke/2026-11-14-doro.md).

The historical 2026-11-18 visual review recorded six actions as accepted under the former scoring workflow. Those scores remain in the Doro evidence for audit history; they are not acceptance criteria for future video-model outputs. See the [Doro evidence](release-evidence/creator-workflow-host-smoke/2026-11-14-doro.md) and current [generation review](pet-generation-review.md).

Video batches use one model result by default. A future or explicitly configured comparison may rank up to three model results as preferences, with every technically processable result remaining available for use. Provider-backed capability/billing APIs and improved source action fidelity remain subsequent work. Receipt-based read recovery is implemented within the exact persisted task/model/binding contract; missing receipts and ambiguous submissions still require reconciliation.

## Verification of this iteration

The pre-change regression run reproduced eight failures: actual provider timing, three missing repair corrections, two lost-task local failures, technical-error diversity dispatch and invalid-content task identity. The accepted-task receipt and cancellation race were also exercised with failing evidence before their fixes.

Fresh focused verification passed 297 tests across video contracts, provider/service behavior, action dispatch, Host/backend integration, candidate persistence and rendering. The retained Doro jump replay made zero paid provider calls: source 1 remained technically processable; source 2 remained rejected as `video_source_clipped`. It did not regenerate or rescore art. Source 2's historical task ID was already missing and was deliberately left unknown. The accepted-checkpoint SHA remained unchanged.

Local replay evidence (outside the repository): `/Users/mango/.codex/visualizations/2026/11/08/01a1bbc5-f32d-75b2-87bb-5624f5fdbd91/doro-2026-11-13/muse-pipeline-reliability-20261115/replay-1794732890379/`. Each manifest explicitly records `sourceGeneratedWithCurrentPrompt: false`, so replay output cannot be confused with a live test of the new prompt. The original source bytes remain untouched.
