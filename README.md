# pi-better-compaction

English | [中文](README.zh-CN.md)

A maintained fork of [`pi-better-compaction`](https://github.com/lll9p/pi-better-compaction) for Pi. It keeps provider-native compaction when possible and adds a safe, observable path for continuing a session after the active model changes.

> Fork repository: <https://github.com/chenhaoxiang/pi-better-compaction>
>
> This README describes the fork on `main`. The upstream npm package and the fork are separate release lines.

## What this fork does

The extension uses a native-first compaction strategy:

1. **Responses APIs** use the provider's native compaction endpoint. The opaque checkpoint is the preferred context for the same model.
2. **Before an opaque checkpoint exists**, configured text models are attempted in order; Pi's default compaction remains the final fallback.
3. **After a native checkpoint**, the fork waits until an incompatible model actually makes a request before generating a portable summary. Merely switching models does not spend a summarization request.
4. If the opaque checkpoint cannot be replayed and a safe portable summary cannot be produced, the request is aborted rather than sent with a placeholder history.

Fork-specific improvements include:

- ordered `localCompactionModels` priorities for installations with several local providers;
- configurable text fallback and portable-summary candidates with deterministic ordering;
- visible portable-summary chunk progress in the Pi status bar;
- serializer and replay fixes for mixed-model history, tool results, and system messages;
- redacted debug artifacts with explicit session and provider-request boundaries.

## Releases and branch policy

This source targets **0.7.4-fork.9**, based on community **0.7.4**, adding narrow Pi 1.7 replay compatibility for completed and grammar custom tool calls while retaining verified resumable portable prefixes, cooperative linear-time chunk planning and native V2 diagnostics. Prior fork.6 and earlier immutable releases remain retained for rollback; older runtimes ignore prefix progress and may need full regeneration. Source version, GitHub publication, disk selection and active-session loading are separate facts. Fork releases use `<community-version>-fork.<revision>`.

- `main`: our maintained integration and release branch, including fork fixes.
- `upstream-main`: an exact mirror of the community's `main`, with no fork commits. Never install from this branch.
- Changes enter `main` through reviewed pull requests; existing branches and history are retained.

Install a reproducible release:

```bash
pi install git:github.com/chenhaoxiang/pi-better-compaction@v0.7.4-fork.9
```

Verify that the matching Release and checksums exist before installing. [GitHub Releases](https://github.com/chenhaoxiang/pi-better-compaction/releases) include the installable package tarball, a provenance manifest, and `SHA256SUMS`. These GitHub releases are not npm publications under the upstream author's namespace. See [release maintenance](docs/releasing.md) for asset installation and future releases.

## Install this fork

Install the maintained fork rather than the similarly named upstream npm package:

```bash
pi install git:github.com/chenhaoxiang/pi-better-compaction@v0.7.4-fork.9
```

For reproducible behavior, pin a reviewed commit instead of a moving branch:

```bash
pi install git:github.com/chenhaoxiang/pi-better-compaction@<reviewed-commit>
```

Restart Pi or run `/reload` after installation. Do not remove or downgrade the extension while an active session depends on an opaque checkpoint; the older runtime may not be able to reconstruct the hidden context.

## Anthropic on-demand compaction

For `anthropic-messages`, the extension uses the provider’s `compact-2026-09-04` beta on demand when Pi compacts, then stores the signed block and its readable text. Matching provider/API/model/base URL can replay the block; other models use the real text summary. An HTTP 400 after block replay retires the block and preserves plaintext history. The Pi-AI compatibility helper is loaded lazily; unavailable beta/helper paths enter the configured fallback instead of breaking Responses startup.

A gateway may inject `context_management` when thinking is enabled. On that specific HTTP 400 rejection, the extension retries the summary once with request thinking omitted; historical thinking blocks, actual usage and later session thinking remain unchanged. Other failures and aborts are not retried through this path.

Selecting an incompatible model may show checkpoint advice, but this fork still prepares portable history only on the first actual request and aborts on unsafe recovery. Model selection itself sends no summary request.

An existing OpenAI opaque checkpoint is **never** summarized as a placeholder by the Anthropic branch: raw-history portability is prepared first, or the request/compaction is aborted. Actual reported input/output/cache usage is recorded; missing/invalid usage is not invented. Tests use synthetic transports, not real accounts; real-provider beta acceptance remains unverified.

## Requirements

- Pi with `@earendil-works/pi-coding-agent` **1.3.0-fork.1 or newer**, using the pinned 1.3 maintenance SDK for development;
- a Node runtime supported by the installed Pi;
- no provider credential or network probe is required during extension startup.

## Configuration

The optional configuration file is:

```text
~/.pi/agent/extensions/pi-better-compaction/config.json
```

The extension does not create this file. With no file, the defaults below apply:

```jsonc
{
  "enabled": true,
  "compactionVersion": "v2",
  "nativeV2IdleTimeoutMs": 0,
  "compactionModel": null,
  "additionalCompactionModels": [],
  "localCompactionModels": [],
  "compactionThinkingLevel": "off",
  "responsesCompactApis": ["openai-responses", "openai-codex-responses"],
  "allowCompactionContinuityBreak": false,
  "notifyOnLoad": false,
  "debug": false,
  "logProviderPayloads": false,
  "logCompactResponses": false,
  "redactSensitiveData": true,
  "artifactRoot": "~/.pi/agent/artifacts/pi-better-compaction"
}
```

| Option | Purpose |
| --- | --- |
| `enabled` | Disable new compaction work while retaining the safety guard for an existing opaque checkpoint. |
| `compactionVersion` | Select the Responses protocol, `v1` or `v2`; `v2` is the default. |
| `nativeV2IdleTimeoutMs` | Optional V2 inactivity limit, integer 0–600000 ms; default `0` disables it. The existing 600-second operation-wide deadline remains. Do not mistake slow native compaction for a stalled transport. |
| `compactionModel` | First explicit text fallback and first portable-summary candidate, in `provider/model` form. |
| `additionalCompactionModels` | Additional text candidates attempted in order. |
| `localCompactionModels` | Ordered `{ modelId, thinkingLevel }` priorities for registered providers whose name contains `local`. |
| `compactionThinkingLevel` | Thinking level for the legacy explicit-provider fallback. |
| `responsesCompactApis` | Narrow the built-in set of APIs that receive a native attempt. |
| `allowCompactionContinuityBreak` | Allow a new native attempt after a checkpoint created by Pi's default compaction; this trades away opaque-window continuity. |
| `debug` / logging options | Write lifecycle, request, and compact-response artifacts. Keep the artifact directory private. |
| `redactSensitiveData` | Redact key-like values in debug artifacts; keep this enabled unless a controlled local investigation requires otherwise. |
| `artifactRoot` | Change the local debug-artifact root. |

Example ordered fallback configuration:

```json
{
  "compactionModel": "codex-local/kimi-k3",
  "additionalCompactionModels": ["codex-local/gpt-5.6-sol"],
  "compactionThinkingLevel": "high"
}
```

Example local model-ID priorities:

```json
{
  "localCompactionModels": [
    { "modelId": "gpt-6-sol", "thinkingLevel": "max" },
    { "modelId": "kimi-k3", "thinkingLevel": "max" },
    { "modelId": "gpt-6-astra", "thinkingLevel": "high" }
  ]
}
```

Native compaction still runs first. The `local` provider-name filter is only a selection convention; it is not proof that a provider is local or trusted.

## Native V2 progress and timeout recovery

Manual and automatic compaction share the same native-first path. V2 status now shows request/headers/streaming/output/completed stages, elapsed and idle seconds, and native attempt number, updating once per second even without response bytes. `deadline-exceeded` and opt-in `idle-timeout` are failures, not user cancellation: they enter the existing safe text/portable fallback. Explicit caller cancellation still stops the chain. The 600-second deadline spans all native attempts; it is not renewed by retries. V1, Anthropic and text-summary transport budgets are unchanged.

An announced or received compaction output without `response.completed` is incomplete: no partial checkpoint is saved and no second native POST is issued. `[DONE]` and `response.incomplete` end the read immediately rather than waiting for HTTP EOF. This does not turn an uncertain billed attempt into a successful checkpoint or guarantee upstream cancellation.

`/compaction-status` shows current transport metadata and at most twelve prior native observations. One context-invisible `pi-better-compaction-native-attempt` entry per returned native operation preserves only closed labels, times, counts and trigger (`manual`/`threshold`/`overflow`) across reload; no prompt, URL, credential, response ID or encrypted blob is recorded. See [diagnostics](docs/compaction-diagnostics.md).

## Recoverable portable prefixes (fork.7)

A completed portable chunk now appends a context-invisible `pi-better-compaction-portable-progress` entry on the existing native branch. A later normal attempt/fresh runtime may reuse it only when the exact native checkpoint, candidate provider/API/model/endpoint, thinking, instructions, chunk policy, complete serialized/raw input prefix and output digest match. Prefixes are never substituted for full business history: remaining chunks must finish before a portable summary can be used. Native checkpoints, actual retained tail and raw history are unchanged. This does not recover cancelled work from older versions that never recorded a prefix.

The optional cache reads at most4096 recent branch entries and retains at most8 candidate checkpoints; each summary is at most1MiB and at most4096 completed chunks are checkpointed. Missing, malformed, out-of-window or changed evidence causes normal safe regeneration, never partial success. Prefix text is private session state, not a public diagnostic or a second history/database. Progress records are not an additional billing source; only actual new-call usage is returned/accounted, including failed manual portable work. Missing or unacknowledged upstream billing remains unknown, not free or refunded.

Chunk preparation sizes messages linearly, yields for native cancellation and rechecks actual serialized chunk size. Large models use the existing conservative half-window bound (with a1MiB payload cap) instead of the old250k cap; accumulated summary plus chunk still must fit the existing safe-input bound. No model, thinking, fallback order, retry worker or global setting changes. A synthetic4000-message fixture covered all input and reduced zero-latency stub calls4→3; CPU timings remain delivery evidence, not real-provider latency, quality, p95 or overall ROI.

Cancellation is cooperative: it stops the chain and keeps successful prefixes, not an unfinished request or a partial native checkpoint. A nonempty streamed fragment is not completion: the production adapter observes the actual SDK stop reason, and caller cancellation/aborted/incomplete output is checked before advancing any prefix; returned usage is retained. Pre-fix candidate progress identities are not reused. A successful local cancel does not prove upstream cancellation/refund. Adoption still requires a normal safe-point runtime transition; do not wake/reload retired or active business sessions to test it.

## Safety boundaries

- A fallback candidate is used only when the current compaction attempt failed before it produced a usable checkpoint.
- A portable summary is generated only for an actual incompatible-model request after native compaction.
- If raw session history cannot be rebuilt or the candidate chain cannot produce a safe summary, the request fails closed.
- The extension never writes Pi's `settings.json`, `models.json`, or session history outside its own extension state and debug artifacts.
- Debug artifacts can contain prompts, tool output, and provider payloads. Store them locally and treat them as sensitive even when redaction is enabled.

## Native replay compatibility

The replay compatibility and bounded diagnostics described below are included in **0.7.4-fork.5**. Existing fork.4 installations and active sessions remain valid rollback/runtime history until explicitly reloaded or replaced.

Pi extensions can annotate machine notices at request time without changing the raw session. Native replay accepts the exact `pi_subagents_notice` provenance envelope for persisted `subagent-*` / `subagent_*` custom messages only when the original body, type, content blocks and item count still match. Pi 1.7 also marks replayed `function_call`/`custom_tool_call` items with the additive `status: "completed"` field. Grammar-constrained calls may switch between `function_call` and `custom_tool_call`; the replay guard accepts only the exact one-string-argument conversion and the completed-status difference, and continues to reject other field changes. The original strict path remains available for unannotated messages. Actual tail items are preserved verbatim; kept messages are not duplicated and the persisted checkpoint is not edited. This compatibility check sends no model request.

This is not a wildcard for custom context changes. Modified bodies or envelope metadata, omissions, human-authored lookalikes, non-completed tool-call statuses and unsafe checkpoint edits still fail closed. Inspect `/compaction-status` after a rejection: `Native replay guard: failed (...)` is a bounded local pre-send observation, not a failed provider call. Reload/tree navigation resets these runtime observations; missing historical diagnostics remain unknown.

## Debugging

Enable local artifacts, then reload and exercise compaction:

```json
{
  "debug": true,
  "logCompactResponses": true
}
```

Run `/reload`, invoke `/compact`, switch to an incompatible model, and inspect:

```text
<artifactRoot>/sessions/<session-id>/
├── provider-requests/
├── compact-responses/
├── compaction-events/
└── lifecycle/
```

## Development and tests

Tests are provider-free and must not use production credentials or private session data:

```bash
npm install --ignore-scripts --package-lock=false
npm test
npm run test:coverage
npm run test:pi
```

The coverage command checks the repository's pinned non-regression baseline. A passing local test suite does not by itself prove a real-provider run, a Git merge, or a published package.

## Read-only status and usage

Use `/compaction-status` to inspect checkpoint kind, current-history portable cache, recent returned-attempt reasons and token observations. `/compaction-status usage` reports only tokens. Compaction-entry usage is already counted by Pi; lazy portable calls are shown separately, not added to `/session`. Missing usage and cost remain unknown. These commands neither call models nor certify endpoint/switch safety. See [diagnostics contract](docs/compaction-diagnostics.md).

## License

MIT
