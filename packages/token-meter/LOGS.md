# pi's own logs (LOGS.md)

What pi writes about its own token usage, cost, quota, routing and experiments, where
it lives, what every field means and how the files join. Installed as
`~/.pi/agent/LOGS.md` by the token-meter Home Manager module; the source is
`packages/token-meter/LOGS.md` in the repo. The analysis of all of it is one command:

    pi-analyse [--since YYYY-MM-DD] [--until YYYY-MM-DD|yesterday] [--agent-dir P] [--out DIR] [--repo P]... [--check] [--apply]

It writes `<out>/<YYYY-MM-DD>-<HHMM>-analysis.md` and `.json` (UTC date and time of
the run, so runs of one day keep their reports; default out:
`~/.pi/agent/reports`). `--check` only checks the data contract below for the period
and exits 1 when a required field is missing (it prints which, how often, and one
example). `--apply` also writes the kill-switch arms to `experiments/state.json`.
Only the scheduled report (`tokenMeter.analyse.schedule`, off by default) runs on a timer: it runs
`pi-analyse --until yesterday` and never `--apply`. Otherwise the analysis runs when the user asks for it.
`--until` (a UTC day, or `yesterday`: the UTC day before the run) takes the time-dependent judgements as of the end of that day:
the 7-day revert windows of Router quality and E0b, and E17's looks. Whole-log sections still count the lines after that day, so a
rerun gives the same report only on the same inputs. Each report lists them (`## Inputs`, JSON `inputs`): every log and settings
file with its bytes and SHA-256, each repository's HEAD and branch refs, and the token-meter version. The notice at session start
shows the new E17 findings of the newest report once; `reports/.notice-seen.json` (in the reports directory, not a report) holds
the findings shown.

All paths are relative to the agent dir (`~/.pi/agent`, or `$PI_CODING_AGENT_DIR`).
All files are append-only JSON Lines (one object per line, UTF-8, `\n`), no prompt or
message text, strings clipped to 256 characters. Timestamps are ISO-8601 UTC.

## Files

| file | writer | one line per | rotation |
| --- | --- | --- | --- |
| `meter/YYYY-MM.jsonl` | token-meter extension (every session, children too) | provider request; also a `levers` line per session (on change), a `compaction` line per pi compaction and a `quota-wait` line per event of the quota waiter | UTC month |
| `task-router/outcomes/YYYY-MM.jsonl` | the pi-task-router extension (main session) | routing event of a delegated task | UTC month |
| `experiments/assignments.jsonl` | experiments extension (main session) | root session's assignment (v2: eligible or not) | none |
| `experiments/blocks.json` | experiments extension | — (one JSON object: the explore queues) | rewritten atomically |
| `guards/events.jsonl` | experiments (correction, rating), cache-lifecycle (peek-after-mask) | guard event | none |
| `experiments/state.json` | `pi-analyse --apply`, `meter-report --arms --posterior` | — (one JSON object) | rewritten atomically |
| `reports/YYYY-MM-DD-HHMM-analysis.{md,json}` | `pi-analyse` | — | one pair per run (UTC; a rerun in the same minute replaces it) |

Settings read by the analysis: `token-meter/settings.json` (`dir`: meter directory,
relative to the agent dir unless absolute, default `meter`; `plans`: each provider's billing class, quota
windows and local rate; `currency.rates`: conversions between currencies),
`experiments/settings.json` (`baseline` of the v1 engine's designs, `strata` objectives, `guards` thresholds),
`task-router/settings.json` (`runaway.requests`, `runaway.usd`; default 150 / $10).

## Schema versions

Every line carries `v` (integer). Readers treat an absent `v` as **0 (legacy)**; a
writer bumps `v` when it removes or changes the meaning of a field (adding an optional
field does not bump it). `pi-analyse` reports the versions per log under *Data quality*.

| log | v0 (absent `v`) | v1 |
| --- | --- | --- |
| meter | lines before 2026-10-03; early lines have no `arm` | `v` added (2026-10-03) |
| outcomes | lines before 2026-10-03 | `v` added (2026-10-03) |
| assignments | design v1 rows (5-character arms, no `design`) | `v`, `design` (`"v2"`: 6 factors; `"v3"` since 2026-10-04; `"v4"`: 3 factors) |
| guards | lines before 2026-10-03 | `v` added (2026-10-03) |

The meter writes `v: 3` (*Meter line versions* below; *Meter line v2*, *Aborted turns*, *Compaction lines*); a levers line keeps
its own `v: 2`, a quota-wait line its own `v: 1` (*Quota-wait lines*). The readers take v0 to v3 alike. A guard line of the v2 engine
carries `design` too. The router's outcome log has its own version rule (pi-task-router's `docs/outcome-log.md`);
its `v: 2` (task-router 0.3.0) is *Version 2* under *task-router/outcomes/YYYY-MM.jsonl*, and the readers take v0 to v2 alike.
assignments **v2** (redesign M5b.1): the experiments engine v2 — a stratum and design id per main session,
eligible or not; see *experiments/assignments.jsonl*. Readers keep reading v0 and v1 rows.

## Join keys

- **Session tree.** `meter.sessionId` is the pi session id. A child (subagent) session
  has `meter.parentSessionId` = its spawner's session id. The **root** of a session is
  found by following `parentSessionId` up; the root session is the unit of the
  experiment (arm, active hours, $ per active hour).
  The analyser counts a `status: "error"` line apart: it is no request (request totals,
  runaway limit, folds, cold resumes) and no activity (active hours).
- **Task ↔ child session.** `outcomes[event=spawn].sessionId` is the child's session id
  (`= meter.sessionId` of the child's lines), `parentSessionId` the spawner's. Every other
  outcome event joins the spawn by `taskId` (the subagent's name).
  `spawn.parentSessionId` is the spawner's session id, which is the `taskId` of its `session` line (v2).
- **Arm.** `assignments.sessionId` is a root session; its `arm` holds for that session
  and every descendant from the assignment's `ts` on (v2: only an eligible row has one). `meter.arm`, `outcomes.arm` (on
  spawn: the parent session's arm; routers before M5b.2 only, see *Join keys*) and `guards.arm` are copies of it at write time.
- **Quota.** `q5h`/`q7d` are the whole Anthropic account's utilisation (pi and every other
  client) in 1 % steps; pi's share = the rise seen in pi's own lines over the rise of the
  account in the same windows. The account's rise is attributed to roots once, from one
  global timeline (see *Analysis* below), never summed per session.

## meter/YYYY-MM.jsonl

| field | type | required | meaning |
| --- | --- | --- | --- |
| `v` | int | yes (v ≥ 1) | schema version |
| `ts` | ISO time | yes | request end (warming: the warm response's time) |
| `sessionId` | string | yes | pi session id |
| `parentSessionId` | string | children | spawner's session id (from the session file path `…/subagents/<parent>/…`) |
| `arm` | string | when the root has an assignment | experiment arm id (`+`/`-` per factor) |
| `provider`, `model` | string | yes | provider and model id |
| `effort` | string | no | thinking level |
| `kind` | `turn` \| `warming` \| `nested` \| `compaction` | yes | an agent turn, a cache-warming request, a request made by an extension, pi's compaction summary (*Compaction lines*); a `levers`, `quota-wait` or `warming-decision` line is no request and has fields of its own (*Levers lines*, *Quota-wait lines*, *Warming decision lines*) |
| `input`, `cacheRead`, `cacheWrite`, `output` | number | when `status` ≠ `error` | tokens |
| `reasoning` | number | no | reasoning tokens (subset of output) |
| `costUsd` | number | when `status` ≠ `error` | pi's API-price cost of the request |
| `status` | int \| `error` | yes | HTTP status, or `error`. An aborted turn (*Aborted turns*) is `error` without response headers and tokens, else its snapshot status (any code, 429 included) or 200 with its tokens, which may be 0 |
| `errorClass` | string | on error | leading HTTP code of the error message, else `error` |
| `retries`, `retryWaitMs` | number | up to v1; v2: turn lines | v1: retries before this request and the time waited, counted by the pi-retry extension; v2: pi's native retry (*Meter line v2*) |
| `q5h`, `q7d` | number (%) | no | account utilisation of the 5-hour and 7-day windows, as read from the response headers of THIS request (parallel sessions log interleaved, slightly stale readings) |
| `q5hReset`, `q7dReset` | ISO time | no | window resets |
| `overage`, `claim`, `fallback` | string | no | raw Anthropic unified-ratelimit headers |
| `rawRatelimit` | object | no | all `anthropic-ratelimit-*` headers (dropped first when a line would exceed 4 KiB) |

**Warming lines.** A response no assistant `message_end` claims is a warm: it becomes a
`warming` line at the session's next request, `agent_settled` or shutdown, with the usage
of pi's `cache_warm` entry at or after the response, or without usage when pi recorded
none (the warm was aborted or failed after its headers). pi ≥ 1.4 may send a warm WHILE a
long turn streams (its timer runs from the turn's request start, 270 s for a 5-minute
TTL): a response between an assistant `message_start` and its `message_end` is always the
warm's, never the turn's, so the turn line keeps its own headers (`q5h`, `status`) and
the warm gets its own line. A warm aborted before its headers gets no line.

### Meter line v2

The writer emitted `v: 2` up to the abort mark, and emits `v: 3` since (the v2 line plus `aborted`, below): the v1 line plus the optional fields below. `v` was bumped to 2 because
`retries` and `retryWaitMs` changed source and meaning and are no longer on every line. A v2
field is present iff it was measured: **absent = unknown, never 0**. The readers (`pi-analyse`,
`meter-report`) take v0 to v3 lines alike; a line stays below 4 KiB with every field at its
largest (`rawRatelimit` is dropped first).

| field | type | present | meaning |
| --- | --- | --- | --- |
| `billing` | `subscription` \| `api` \| `free` \| `local` | every line (`pi-analyse --check` requires it from v2) | billing class of the provider, from `plans` in `token-meter/settings.json` (Home Manager: `tokenMeter.plans`); a provider without a plan is `api` |
| `design` | string | when the experiments extension names the session's design | the experiment design of `arm`: the v2 engine's design id (a v1-engine arm names none) |
| `cacheWrite1h` | number | when the provider reports the split (Anthropic) | the part of `cacheWrite` written with the 1-hour TTL |
| `durationMs` | int (ms) | turn lines whose request the session sent | the session's last own provider request (a `before_provider_request` right after the agent loop's `context` event) to this `message_end`; a resend restarts it, a warm's or a compaction's send (no `context` event) does not |
| `ttftMs` | int (ms) | when a stream event followed that request | the request to its first `provider_stream_event` |
| `promptMs`, `genMs`, `cacheN`, `promptN` | int (ms, ms, tokens, tokens) | when the last stream event of the request that carries them has a llama.cpp `timings` object (an openai-completions stream: pi 1.4 passes each SDK chunk to `provider_stream_event` unchanged, and llama-server ends a stream with `timings`) | `timings.prompt_ms`, `timings.predicted_ms`, `timings.cache_n`, `timings.prompt_n`, each rounded and written iff it is a finite number ≥ 0; absent for any other provider (never 0) |
| `systemHash` | 16 hex digits | turn lines whose send ran pi's `context_with_system` (pi ≥ 1.4) | the first 16 hex digits of a sha256 over the system state the session sent: system prompt, prompt sections, tool list (name, description, parameters), replayed from that event's system messages as pi-ai does; a change between two requests of a branch is the cache-miss cause `prefix` (*Analysis: cache misses*). Neither the prompt nor the tools are written. Limits: it is the state as pi-ai folds the system messages; a model that takes system messages mid-conversation (the current Claude models on the `anthropic` provider) gets a later section or tool change appended after the cached prefix, which loses nothing, yet the hash changes; a prompt set by `forceSystemPrompt` (applied after `context_with_system`) is not seen |
| `errorKind` | `context_overflow` \| `rate_limit` \| `other` | `status: "error"` | class of the error message: `context_overflow` exactly when pi 1.4 takes it for one (pi-ai's overflow patterns, mirrored; throttling and rate-limit texts never are), then a leading 429, a throttling or a rate-limit text → `rate_limit`; else `other` (an overloaded server too). The message itself is never written |
| `aborted` | `true` | v3: turn lines whose message pi ended with `stopReason: "aborted"` (the user's Esc, or pi giving up its retries: "Aborted after 3 retry attempts") | the turn was aborted: it is no request and no error (*Aborted turns*). Never written as `false` |
| `retries`, `retryWaitMs` | int, int (ms) | turn lines | pi's native retry: `retries` = 1 when this request is pi's resend of the session's previous request that failed (an `error` line, not a context overflow, with no other message and no end of the run in between), else 0; `retryWaitMs` = that failure's `message_end` to this request. Absent on warming lines (pi never resends a warm) |

The count is per request: a failed attempt is an `error` line of its own, and each resend
carries `retries: 1`, so Σ `retries` over lines is the number of resends (three failures
before a success: four lines, `retries` 0, 1, 1, 1). pi does not retry a context overflow (it
compacts), so the next request after one is no retry. v1 lines counted the retries of the
pi-retry extension (its own backoff) and put an episode's total on its last line: Σ `retries`
(and Σ `retryWaitMs`) over a period compares across v1 and v2, a single line's value does not.
On v2 the final line of an episode that succeeds after retries carries 1, whatever the number
of attempts; take the retry rate from Σ `retries`, never from "lines with `retries` > 0".

`retries: 0` means no resend by pi's session (agent-level) retry was seen. Retries inside the
provider client (pi's `retry.provider.maxRetries`, default 0) send one request as far as the
meter sees and are not counted; with pi's `retry.enabled: false` every line has 0. One case is
miscounted: an extension that continues the run (`continue` from `agent_before_settle`) right
after a failed attempt that pi did not retry, with no message in between, makes that request
count as a retry. A warm's send never ends a retry wait.

`plans` (`token-meter/settings.json`) maps a provider name to `{ "billing", "windows", "rate" }`:
`windows` (`5h`, `7d`) are a subscription's quota windows, `rate` (`{ "amount", "currency",
"per": "hour" }`, only with `billing: "local"`) the price of a local provider's active time. The
meter writes only `billing`; the analysis reads the rest from the same file.

A subscription turn on a 1-hour cache, a rate-limited attempt and its retry, a warm, a
context overflow and a local child turn:

```jsonl
{"v":3,"ts":"2026-11-03T10:00:04.200Z","sessionId":"s-main","arm":"-+-","provider":"anthropic","model":"claude-opus-5-5","effort":"high","kind":"turn","billing":"subscription","input":12,"cacheRead":48000,"cacheWrite":1500,"cacheWrite1h":1500,"output":420,"costUsd":0.06,"status":200,"retries":0,"retryWaitMs":0,"durationMs":4200,"ttftMs":900,"systemHash":"3f9a0c2d71e4b856","q5h":12,"q5hReset":"2026-11-03T14:00:00.000Z","q7d":31,"q7dReset":"2026-11-07T00:00:00.000Z"}
{"v":3,"ts":"2026-11-03T10:01:00.300Z","sessionId":"s-main","arm":"-+-","provider":"anthropic","model":"claude-opus-5-5","effort":"high","kind":"turn","billing":"subscription","status":"error","retries":0,"retryWaitMs":0,"errorClass":"429","errorKind":"rate_limit","durationMs":300}
{"v":3,"ts":"2026-11-03T10:01:07.400Z","sessionId":"s-main","arm":"-+-","provider":"anthropic","model":"claude-opus-5-5","effort":"high","kind":"turn","billing":"subscription","input":30,"cacheRead":49500,"cacheWrite":800,"cacheWrite1h":800,"output":510,"costUsd":0.05,"status":200,"retries":1,"retryWaitMs":2000,"durationMs":5100,"ttftMs":1100,"systemHash":"3f9a0c2d71e4b856","q5h":13,"q5hReset":"2026-11-03T14:00:00.000Z","q7d":31,"q7dReset":"2026-11-07T00:00:00.000Z"}
{"v":3,"ts":"2026-11-03T10:55:37.000Z","sessionId":"s-main","arm":"-+-","provider":"anthropic","model":"claude-opus-5-5","kind":"warming","billing":"subscription","input":0,"cacheRead":50300,"cacheWrite":0,"output":1,"costUsd":0.03,"status":200}
{"v":3,"ts":"2026-11-03T11:02:00.800Z","sessionId":"s-main","arm":"-+-","provider":"anthropic","model":"claude-opus-5-5","effort":"high","kind":"turn","billing":"subscription","status":"error","retries":0,"retryWaitMs":0,"errorClass":"400","errorKind":"context_overflow","durationMs":800}
{"v":3,"ts":"2026-11-03T11:10:21.000Z","sessionId":"s-child","parentSessionId":"s-main","arm":"-+-","provider":"llama","model":"qwen3.8","kind":"turn","billing":"local","input":2400,"cacheRead":0,"cacheWrite":0,"output":350,"costUsd":0,"status":200,"retries":0,"retryWaitMs":0,"durationMs":21000,"ttftMs":2600}
```

### Meter line versions

| `v` | writer | what it added |
| --- | --- | --- |
| 0 (absent) | before 2026-10-03 | early lines have no `arm` |
| 1 | 2026-10-03 | `v`; `retries`, `retryWaitMs` from the pi-retry extension on every line |
| 2 | 0.3.0 | *Meter line v2*: billing class, timing, native retries, `errorKind`, `systemHash` … |
| 3 | the abort mark | `aborted`; the zero-token history rule below ends at v2 |

A `v: 3` line was written by a writer that marks every abort, so a v3 turn line with a numeric status and no tokens is a request
(a provider that reports no usage, an empty completion), never an abort. Levers lines keep `v: 2` (their own shape); quota-wait
and warming-decision lines have their own `v: 1`.

### Aborted turns

An aborted assistant message is no successful request. The writer marks its turn line `aborted: true` and, unless
it has response headers (a snapshot: its `status` and quota are kept) or tokens (partial usage of an abort mid-stream, a local
generation or an Anthropic stream, is written), sets `status: "error"` with `errorClass: "error"` and `errorKind: "other"`
(the message text is never copied). An abort sets no `failedAt`: pi does not retry it, so the next request is no retry
(`retries: 0`, and an earlier failure's pending retry is cleared).

The readers (`pi-analyse`, `meter-report`) do not count an aborted turn as a request, nor as an error (so it is no rate
limit, no fold, no activity, no local machine time), and show it apart: `aborted` in Cost (a row only when above 0) and as a
column of `meter-report` (only when some line is aborted). Its tokens and $ still add up. A turn line counts as aborted when it
has `aborted: true` or, for the lines written before the mark (**v0 to v2 only**, never a v3 line), when its `status` is a number and its `input`,
`output`, `cacheRead` and `cacheWrite` are all 0 or missing (a response that was answered always has output: those lines are
the aborted messages the old writer logged as `status: 200`). A warming, nested or compaction line is never aborted. The history rule may mistake a v0–v2 request of a provider that reports no usage for an
abort (it would then be left out of the request counts).

One rule in every reader: an aborted line is never a request (Cost, Budget, Cache, Delegation, Experiments, `meter-report`), and a line
with `aborted: true` adds no machine time (Local, the `wallMs` and `localCost` objectives, the local column of a cloud unit). Its tokens and $
stay in the token and cost totals. The contract does not require usage on an aborted line (a snapshot without a usage object).

### Compaction lines

pi's own compaction (at the threshold, after a context overflow, `/compact`) asks the model for a summary outside the
agent loop. Without provider hooks no `before_provider_request`, `after_provider_response` or `message_end` sees that request.
Its `session_compact` event carries the compaction entry with the request's `usage` (pi 1.4), and the meter writes one
`kind: "compaction"` line from it: `provider`/`model` = the session's model at that moment (`unknown` when an extension
made the summary, `fromExtension`; on a virtual model the virtual one, though pi summarizes with the model it resolves to), `status` 200, tokens and `costUsd` from the entry; no `durationMs`, `ttftMs`
or `retries` (not observed).
A hooked child (`spec.requestHooks` of pi-actor-subagents) fires the provider hooks for its summary request too: its response
is taken at `session_compact`, and the line carries that response's `status` (200 unless it failed) and the quota fields of its
headers, as a turn line does. No `warming` line is left for it. Without hooks the status is 200 and there are no quota fields.
A branch summary (`/tree` with a summary) has no `session_compact`: pi fires `session_before_tree` before it and `session_tree` after
it. A hooked child's branch-summary response is discarded at `session_tree` (no line: there is no branch-summary line kind, and its usage
sits on the branch-summary entry, which the meter does not read), so it never flushes as a phantom `warming` line. A warm parked
before `session_before_tree` is flushed there as it would be at the next send. An entry without usage gets no line. With infinite-context loaded pi never
compacts (it cancels every `session_before_compact`), so these lines come from sessions without it. The analysis counts them
as requests (cost, *By model*, active hours, quota) but not as a step of the session's cached branch: the *Cache* branches take
turn and warming lines only, the fold ledger agent turns (and warms as readers of the prompt). Their `durationMs` is unknown, so
the experiment's timed objectives (`wallMs`, `localCost`) leave them out.

```jsonl
{"v":3,"ts":"2026-11-03T12:30:10.000Z","sessionId":"s-bench","provider":"anthropic","model":"claude-opus-5-5","kind":"compaction","billing":"subscription","input":152000,"cacheRead":0,"cacheWrite":0,"output":2100,"costUsd":0.81,"status":200}
```

### Levers lines

The value of each lever (a pi setting, an extension's or pi-economics' own control) a session ran with, who decided it
and whether it was read back (design §5.3). One line per session at its first `before_agent_start`, then a new line only
when a lever changed (the line without `ts` differs): a session's levers at any moment are those of its last levers line
before it. The last line decides: a lever read back `confirmed` at one prompt and changed by an
extension at a later one is `refused` from that line on, and an analysis that reads a session's last line (per-protocol) leaves
it out whatever the earlier prompts showed. Every request reader skips these lines (`pi-analyse`, `meter-report`, the request rules of `--check`).

| field | type | required | meaning |
| --- | --- | --- | --- |
| `v` | `2` | yes | schema version |
| `ts` | ISO time | yes | when the levers were read |
| `sessionId` | string | yes | pi session id |
| `parentSessionId` | string | children | as on request lines |
| `kind` | `levers` | yes | |
| `arm`, `design` | string | as on request lines | experiment arm and design |
| `eligible` | boolean | yes | the session is an experiment unit: a main session with an arm (a child is no unit of its own: `false`, even with its root's arm) |
| `stratum` | string | with an arm of the v2 engine | the experiment stratum of the session (a child: its root's) |
| `levers` | object | yes | lever id → state `{ v, s, a?, rb?, tier? }` |

A state: `v` = the effective value, a level name, a number or a boolean (never free text); `s` = its source, `pe`
(pi-economics assigned it), `ext` (an extension chose it: its default or its own experiment) or `fixed` (configuration or
pi's default); `a` = the value pi-economics assigned and `rb` = the read-back, both present exactly when it assigned one:
`confirmed` (`v` = `a`), `refused` (`v` ≠ `a`, `s` is `ext` or `fixed`) or `unverified` (no observer: `v` = `a` assumed);
`tier` = how the add-on applied it (`seed`, `control`, `replace`, `shadow`). The writer drops an engine state that breaks one of
these rules (one warning per lever id; the line is written without it) and refuses a line over 4 KiB or one whose own
observation breaks them (it then warns once and writes none).

Observed today, all `s: "fixed"`: pi's settings as pi 1.4 merges them (`<agentDir>/settings.json`, overridden key by key by
`<cwd>/.pi/settings.json` when the project is trusted, pi's defaults for unset keys; each file migrated first as pi does,
`websockets` → `transport`, `retry.maxDelayMs` → `retry.provider.maxRetryDelayMs`; `defaultTools` lists of `+name`/`-name` modify
the inherited selection): `pi.cacheWarming` (global only), `pi.promptCache` (`PI_CACHE_RETENTION`), `pi.compaction.{enabled,reserveTokens,keepRecentTokens}`
(per-model overrides of the session's model), `pi.branchSummary.{reserveTokens,skipPrompt}`, `pi.codemode.{mode,inlineBudget}`,
`pi.transport`, `pi.retry.{enabled,maxRetries,baseDelayMs,maxAgentDelayMs}`, `pi.retry.provider.{timeoutMs,maxRetries,maxRetryDelayMs}` (`timeoutMs` defaults to `httpIdleTimeoutMs`, parsed as pi does; `"disabled"` or
0 = 2147483647),
`pi.images.{autoResize,blockImages}`, `pi.thinkingBudgets.{minimal,low,medium,high}`, `pi.defaultThinkingLevel` (the configured default
for a new session: the session model's `modelThinkingLevels` entry, else `defaultThinkingLevel`, else `medium`; not the level the session
ran with, which a resumed session's recorded level, `/thinking`, a CLI option or clamping to the model can change: that one is `effort` on
the request lines; the effective level is the add-on lever `pi.thinkingLevel` below) and
`pi.defaultTools.<tool>` (a boolean per pi tool: read, bash, powershell, edit, write, grep, find, ls, codemode, tool_search). A value pi
would reject leaves its lever out (unknown); `cacheWarming` falls back to `streaming` as in pi. With infinite-context's settings entry on
the session branch `pi.compaction.enabled` is `{ "v": false, "s": "ext" }` (it cancels every native compaction); the other
`pi.compaction.*` levers are then inert and the analysis leaves them out. The entry stays on the branch: a session resumed in a pi
without infinite-context still reads `{ false, ext }`.
The same record gives `infinite-context.nudgeAtTokens` (the limit infinite-context holds, from the latest record with a number and a `nudgeAtPercent`: the extension completes its record with it, the engine's seed has none): `{ "v": <tokens>, "s": "ext" }` when the record has a `nudgeAtTokensRange` (the extension drew it from its rule's range: its own experiment), `{ "v": <tokens>, "s": "fixed" }` when it has none (a number the configuration fixed). It has no `a`, `rb` or `tier`: nobody assigned it. Only where no experiments factor is on that lever: with one, the engine's state (`s: "pe"`, `a`, `rb`, `tier`) is the line's, whatever the meter read.

`pe`, `a`, `rb` and `tier` come from the experiments engine (redesign M5b.2): on the extensions' internal channel
`pi-economics:levers:v1` (each runtime's own `pi.events`) it publishes a session's assignment with the states of its
add-ons' levers, and the meter adds them to the line. Where the meter observed the same lever differently (a pi setting, an
extension's evidence), the observation wins: its value and source, the engine's assignment kept as `a` with `rb: "refused"`
(`confirmed` pe when the observation equals `a`). The add-ons today are the bench-only `pi.compaction.enabled`,
`pi.compaction.reserveTokens` and `pi.compaction.keepRecentTokens` (tier `seed`, read back from pi's effective settings:
the trusted project's over the global file, `compaction.modelOverrides` of the session's model, pi's default when unset; a
level the settings did not carry reads back `refused`; they are not in the catalogue of online levers) and cache-lifecycle's
`cache-lifecycle.warmPolicy`, `cache-lifecycle.mainCacheTtl` and `cache-lifecycle.maskOnCold` (tier `replace`:
cache-lifecycle applies the assigned level itself; a lever starts only once cache-lifecycle asked the channel in that
runtime). `mainCacheTtl` is read back from each assistant `message_end`'s usage (`cacheWrite1h` > 0: `1h`, other cache
writes: `5m`, no cache write: nothing seen); `warmPolicy` and `maskOnCold` have no observer and stay `unverified`. `mainCacheTtl`
is a main session's lever: cache-lifecycle writes 5 m in a child whatever the arm says, so a child's levers line carries
no entry for it.
The seed tier adds `infinite-context.nudgeAtTokens` (redesign M7a) in a session whose factor is on it: `v` and `a` are
tokens (the level is a fraction of the range the session's model resolves to: its `modelOverrides` key, else the top level), `rb` is read from infinite-context's settings record on the branch
(`confirmed`; an extension that redrew: `refused`, `s: "ext"`, `v` = its draw), and a rule that is a fixed number gives `refused`,
`s: "fixed"`, `a` = the level (a fraction: there are no tokens to assign).
Two data-only kinds set pi itself (redesign M7b; tier `control`, read back at `before_agent_start`, a main session's levers: a
child's levers line omits both, its level and tools are the actor's): `pi.thinkingLevel` (levels `off`, `minimal`, `low`, `medium`,
`high`, `xhigh`; set with `setThinkingLevel` when the engine's session starts and read back with `getThinkingLevel`: the level the
session runs with, where `pi.defaultThinkingLevel` is the configured default) and `pi.activeTool(<name>)` (levels `false`, `true`:
whether `getActiveTools` lists the tool; a tool pi does not register is infeasible and reads back `fixed`: nobody chose that). A
value other than the assigned one is `refused`, with source `fixed` when it is what pi reported right after the engine set it
(pi clamped the level to the model's, or would not activate the tool) and `ext` otherwise (another extension, `/thinking` or pi's reset at a model switch changed it afterwards: the
source does not tell them apart). In a resumed or reloaded session pi restores the level before the engine starts, so
the engine does not set `pi.thinkingLevel` there (the active tools are still set): it reads back what the session runs with,
`refused` and `fixed` when that is not the assigned level (a change after the start: `ext`). The data-only seed kind `session-entry(<customType>,<field>)` (redesign M7c; tier `seed`,
read back at `before_agent_start`, also in a child, seeded with its root's level) appends the custom entry `{ <field>: <level> }`
to the session branch before an extension that adopts recorded values reads it, and reads back the latest entry of that type:
the seed when the target adopted it, the target's own record (`refused`, source `ext`) when it drew another value. A record whose field holds no level a levers line can carry (an object, `null`, a string that is no level
name) counts as another value, recorded as `invalid` (never the assigned level). The factor declares a `target` (a name pi
lists as a tool or a command): the seed is no evidence, a target pi lists is, so `confirmed` needs the target listed at the
read-back and the latest record to hold the level; without a `target`, or with the target not listed, the state stays
`unverified`. A record the target wrote that differs from the level is `refused` whether or not the target is listed. A
target that is listed but ignores the seed without recording anything still reads `confirmed`: the read-back sees what the
target records, never that it adopted.
When the branch already holds another record of the type at the seed (a target that runs before pi-economics recorded its own
value; extension order is the consumer's), the seed is appended all the same but the state stays `unverified` until a later
entry, the target's, shows what it used; the engine does not append the seed again when the latest record already holds
the level (a reload).
A level name may start with a digit (`5m`, `1h`) and holds lowercase letters, digits, `_` and `-` (at most 32 characters). A read-back that changes
a state writes a new levers line. A child runtime's experiments never draws: it derives its root's assignment (the
session file's directory `subagents/<root>/`, or for an in-memory child the actor's agent list) and serves it on the
child's own channel, so an in-memory child (no session file) takes its `parentSessionId` and the root's `arm`, `design`
and `stratum` from there. The actor binds children headless: an in-memory session with a UI is never a child. Residual
for in-memory sessions without a UI (print mode), in the short window while the actor creates a child: a new main can be
taken for the previous main's child, and a child created after the actor dropped its records for a main.

A main session's first line (complete), its line after the first read-backs (`mainCacheTtl`; `pi.thinkingLevel`, which pi clamped
to the model's highest) and a child line under infinite-context (both shortened: the writer always writes every lever; the
child's omits the main-only levers):

```jsonl
{"v":2,"ts":"2026-11-03T09:59:58.100Z","sessionId":"s-main","kind":"levers","arm":"010","design":"b4d458675108","eligible":true,"stratum":"api","levers":{"pi.cacheWarming":{"v":"streaming","s":"fixed"},"pi.promptCache":{"v":"short","s":"fixed"},"pi.compaction.enabled":{"v":true,"s":"fixed"},"pi.compaction.reserveTokens":{"v":16384,"s":"fixed"},"pi.compaction.keepRecentTokens":{"v":20000,"s":"fixed"},"pi.branchSummary.reserveTokens":{"v":16384,"s":"fixed"},"pi.branchSummary.skipPrompt":{"v":false,"s":"fixed"},"pi.codemode.mode":{"v":"on","s":"fixed"},"pi.codemode.inlineBudget":{"v":3000,"s":"fixed"},"pi.transport":{"v":"auto","s":"fixed"},"pi.retry.enabled":{"v":true,"s":"fixed"},"pi.retry.maxRetries":{"v":3,"s":"fixed"},"pi.retry.baseDelayMs":{"v":2000,"s":"fixed"},"pi.retry.maxAgentDelayMs":{"v":60000,"s":"fixed"},"pi.retry.provider.timeoutMs":{"v":300000,"s":"fixed"},"pi.retry.provider.maxRetries":{"v":0,"s":"fixed"},"pi.retry.provider.maxRetryDelayMs":{"v":60000,"s":"fixed"},"pi.images.autoResize":{"v":true,"s":"fixed"},"pi.images.blockImages":{"v":false,"s":"fixed"},"pi.thinkingBudgets.minimal":{"v":1024,"s":"fixed"},"pi.thinkingBudgets.low":{"v":2048,"s":"fixed"},"pi.thinkingBudgets.medium":{"v":8192,"s":"fixed"},"pi.thinkingBudgets.high":{"v":16384,"s":"fixed"},"pi.defaultThinkingLevel":{"v":"medium","s":"fixed"},"pi.defaultTools.read":{"v":true,"s":"fixed"},"pi.defaultTools.bash":{"v":true,"s":"fixed"},"pi.defaultTools.powershell":{"v":false,"s":"fixed"},"pi.defaultTools.edit":{"v":true,"s":"fixed"},"pi.defaultTools.write":{"v":true,"s":"fixed"},"pi.defaultTools.grep":{"v":false,"s":"fixed"},"pi.defaultTools.find":{"v":false,"s":"fixed"},"pi.defaultTools.ls":{"v":false,"s":"fixed"},"pi.defaultTools.codemode":{"v":false,"s":"fixed"},"pi.defaultTools.tool_search":{"v":false,"s":"fixed"},"cache-lifecycle.warmPolicy":{"v":"native","s":"pe","a":"native","rb":"unverified","tier":"replace"},"cache-lifecycle.mainCacheTtl":{"v":"1h","s":"pe","a":"1h","rb":"unverified","tier":"replace"},"cache-lifecycle.maskOnCold":{"v":"off","s":"pe","a":"off","rb":"unverified","tier":"replace"}}}
{"v":2,"ts":"2026-11-03T10:00:04.200Z","sessionId":"s-main","kind":"levers","arm":"010","design":"b4d458675108","eligible":true,"stratum":"api","levers":{"pi.cacheWarming":{"v":"streaming","s":"fixed"},"cache-lifecycle.warmPolicy":{"v":"native","s":"pe","a":"native","rb":"unverified","tier":"replace"},"cache-lifecycle.mainCacheTtl":{"v":"1h","s":"pe","a":"1h","rb":"confirmed","tier":"replace"},"cache-lifecycle.maskOnCold":{"v":"off","s":"pe","a":"off","rb":"unverified","tier":"replace"},"pi.thinkingLevel":{"v":"high","s":"fixed","a":"xhigh","rb":"refused","tier":"control"}}}
{"v":2,"ts":"2026-11-03T11:10:00.000Z","sessionId":"s-child","parentSessionId":"s-main","kind":"levers","arm":"010","design":"b4d458675108","eligible":false,"stratum":"api","levers":{"pi.compaction.enabled":{"v":false,"s":"ext"},"pi.compaction.reserveTokens":{"v":16384,"s":"fixed"},"pi.defaultThinkingLevel":{"v":"medium","s":"fixed"},"infinite-context.nudgeAtTokens":{"v":142000,"s":"ext"},"cache-lifecycle.warmPolicy":{"v":"native","s":"pe","a":"native","rb":"unverified","tier":"replace"},"cache-lifecycle.maskOnCold":{"v":"off","s":"pe","a":"off","rb":"unverified","tier":"replace"}}}
```

### Quota-wait lines

The quota waiter (pi-quota-wait, its own extension, not part of pi-economics) pauses a session whose provider's quota window
is exhausted until the window resets, and emits an event on the session's bus `quota-wait:v1` when a wait starts, when it
ends and when it skips a rate limit it does not wait for. The meter writes each event as one `kind: "quota-wait"` line with
its own `v: 1`: the event's fields, its `type` written as `phase`, `ts` the event's, plus the joins `parentSessionId`, `arm`,
`design` and the provider's `billing` when known (an event field of one of those names never overrides them). An event of
another version or type gets no line. These lines are no requests: every request reader skips them (`pi-analyse`,
`meter-report`, the request rules of `--check`, the bench's metrics); the Budget's *Quota waits* reads them
(*Analysis: budget*). Only *Data quality* sees them: it counts them among the meter's lines and under `v` 1 in its version
counts, and the meter log's first and last line and the period's span (first, last) may be a quota-wait line (a wait that
ends after the last request extends them).

The router's own `quota` lines (`task-router/outcomes`, `source: quota-wait`) may describe the same wait; they are
not the meter's quota-wait line and are never added to it.

| field | type | required | meaning |
| --- | --- | --- | --- |
| `v` | `1` | yes | schema version of the line (the event's contract version) |
| `ts` | ISO time | yes | the event's time |
| `sessionId` | string | yes | the waiting session |
| `parentSessionId`, `arm`, `design` | string | as on request lines | joins |
| `kind` | `quota-wait` | yes | |
| `phase` | `start` \| `end` \| `skip` | yes | a wait began, a wait ended, a rate limit not waited for |
| `provider`, `model` | string | yes | the provider whose window is exhausted, the session's model |
| `billing` | string | when the provider has a plan | as on request lines |
| `waitId` | string | start, end | one wait; a re-armed wait keeps it |
| `window` | `5h` \| `7d` | start, end; skip when known | the exhausted window |
| `scope` | string | no | the window's scope (a model family with a window of its own) |
| `resetAt` | ISO time | start, end; skip when known | the window's reset; an end's is the final one (after re-arms) |
| `wakeAt` | ISO time | start | when the session resumes (reset plus margin and jitter) |
| `source` | `failure-headers` \| `episode` \| `last-known` \| `usage-probe` \| `restart-record` | start | where the reset time came from |
| `role`, `mode` | `lead` \| `follower`, `hold` \| `restart` | start, end | the waiter's coordination role and how it waits |
| `waitedMs`, `rearms` | number | end | time waited, times re-armed on a later reset |
| `outcome` | `resumed` \| `cancelled` | end | |
| `reason` | string | skip; end when cancelled | skip: `beyond-max-wait`, `no-reset`, `loop`; cancel: `abort`, `model-switch`, `shutdown`, `command`, `superseded` |

A wait resumed after a pi restart (quota-wait's `resumeAfterRestart`) shows as the old wait's start without an end (counted
as interrupted, its time before the restart untimed) and a new wait, another `waitId`, with `source: "restart-record"` (its
`waitedMs` 0 when the reset had passed by then).

A child's wait of the 5-hour window (start and end) and a main session's skip of a 7-day window too far away:

```jsonl
{"v":1,"ts":"2026-11-03T12:40:01.000Z","sessionId":"s-child","parentSessionId":"s-main","kind":"quota-wait","phase":"start","provider":"anthropic","model":"claude-opus-5-5","billing":"subscription","waitId":"qw-1","window":"5h","resetAt":"2026-11-03T14:00:00.000Z","wakeAt":"2026-11-03T14:00:17.000Z","source":"failure-headers","role":"follower","mode":"hold"}
{"v":1,"ts":"2026-11-03T14:00:19.000Z","sessionId":"s-child","parentSessionId":"s-main","kind":"quota-wait","phase":"end","provider":"anthropic","model":"claude-opus-5-5","billing":"subscription","waitId":"qw-1","window":"5h","resetAt":"2026-11-03T14:00:00.000Z","waitedMs":4818000,"rearms":0,"role":"follower","mode":"hold","outcome":"resumed"}
{"v":1,"ts":"2026-11-05T10:00:00.000Z","sessionId":"s-main","kind":"quota-wait","phase":"skip","provider":"anthropic","model":"claude-opus-5-5","billing":"subscription","window":"7d","scope":"opus","resetAt":"2026-11-07T00:00:00.000Z","reason":"beyond-max-wait"}
```

### Warming decision lines

While a session's prompt cache lives, pi asks its extensions whether to warm it (`cache_warming_decision`, about 4.5 min
after the session's last request with the 5-minute tier). cache-lifecycle answers every such question and publishes its
answer on the session's bus `pi-economics:warming-decision:v1` (since 0.7.0); the meter writes each as one
`kind: "warming-decision"` line with its own `v: 1`, plus the joins `parentSessionId`, `arm` and `design`. A payload that is no
valid decision gets no line. These lines are no requests: their kind is in `NON_REQUEST_KINDS`
(`packages/token-meter/core/kinds.ts`, the one list every request reader skips: `pi-analyse`, `meter-report`, the request rules
of `--check`, the bench's metrics). *Cache*'s *Warming by state* reads them (*Analysis: warming by state*); *Data quality* counts
them among the meter's lines and under `v` 1.

cache-lifecycle's rule, the first that holds: a quota wait of the session's provider ⇒ `defer` (`quota-wait`); an idle session
whose requests carry the 1 h lifetime on the provider it uses now ⇒ `stop` (`retention-1h-idle`: pi's own 1 h schedule would
ping after 54 min, past its 30-minute idle limit, so it sends no idle ping), a streaming one ⇒ `stop` too
(`retention-1h-streaming`, since 0.14.0: the 1 h write covers any wait under 60 minutes, and pi's 60-minute streaming age cap
ends its pings anyway; the price: a streaming wait of 60 to about 118 minutes now misses once, a 1 h rewrite, where the pings
would have kept the cache), both under both `warmPolicy` levels and for every role and state; `warmPolicy`
`native` ⇒ `defer` (`native-policy`); no actor ⇒ `defer` (`no-actor`); a finished child ⇒ `stop` (`finished`); a main with
running children ⇒ `warm` (`running-children`); a child awaiting a reply ⇒ `warm` (`awaiting-reply`); else `defer` (`none`).
`defer` returns nothing: pi's own answer (`piAction`) stands. A streaming session (a long tool call) with the 5-minute
lifetime keeps pi's 4.5-minute cadence; before 0.14.0 a streaming 1 h session kept it too.

| field | type | required | meaning |
| --- | --- | --- | --- |
| `v` | `1` | yes | schema version of the line |
| `ts` | ISO time | yes | the meter's time when the decision arrived |
| `sessionId` | string | yes | the session pi asked about |
| `parentSessionId`, `arm`, `design` | string | as on request lines | joins |
| `kind` | `warming-decision` | yes | |
| `provider`, `model` | string | yes | the session's model at the question; `unknown` when pi gave none |
| `role` | `main` \| `child` | yes | `child` when the actor lists the session as a child or its assignment names a parent |
| `state` | `awaiting` \| `running-parent` \| `finished` \| `none` \| `unknown` | yes | a child awaiting a reply, a main with running children, a finished (paused) child, none of these; `unknown` without the actor |
| `phase` | `idle` \| `streaming` | yes | `ctx.isIdle()`; without it `idle` iff `continuation` < 1; else `streaming` |
| `retention` | `5m` \| `1h` | yes | the retention the decision used: `1h` iff the session's last request with a `cache_control` (as cache-lifecycle sent it) carried a 1 h ttl, on the provider the session uses now; else `5m` (also before any request) |
| `piTier` | `short` \| `long` | yes | pi's own cache tier (`PI_CACHE_RETENTION=long` ⇒ `long`), which times pi's pings |
| `delayMs` | int (ms) | when the model lists its cache lifetime | pi's delay to the next ping for `piTier`: `max(1, ⌊min(0.9·T, T − 10 s)⌋)` (270 000 for 5 min) |
| `ping` | int ≥ 1 | yes | the question's number since the session's last message (`message_end`) |
| `tokens` | int | yes | the prompt the warm would read: input + cacheRead + cacheWrite of the branch's last assistant message (0 without one or without usage) |
| `idleMs` | int (ms) | yes | time since the session's last `message_end` (0 without one) |
| `running` | int | yes | running agents in the actor's list other than `main` (0 without the actor) |
| `policy` | `native` \| `orchestrator-aware` | yes | the session's `warmPolicy` |
| `piAction` | `warm` \| `stop` | yes | pi's own answer before the extensions' |
| `action` | `warm` \| `stop` \| `defer` | yes | cache-lifecycle's answer (`defer`: none, pi's stands) |
| `reason` | `quota-wait` \| `retention-1h-idle` \| `retention-1h-streaming` \| `native-policy` \| `no-actor` \| `finished` \| `running-children` \| `awaiting-reply` \| `none` | yes | the rule that decided (above) |
| `warmCost`, `missCost`, `continuation` | number | when pi sent them | pi's estimates: a warm's cost, a miss's cost, the probability that a request arrives in time (`continuationProbability`: 0.15 idle, 1 streaming) |

Another extension's handler after cache-lifecycle's may override its answer (pi takes the last); only a following `warming`
line shows that a warm was sent.

A main with running children in a 5-minute arm kept warm, and a 1 h main of a `native` arm that waits idle, stopped:

```jsonl
{"v":1,"ts":"2026-11-03T11:04:31.000Z","sessionId":"s-main","arm":"100","design":"b4d458675108","kind":"warming-decision","provider":"anthropic","model":"claude-opus-5-5","role":"main","state":"running-parent","phase":"idle","retention":"5m","piTier":"short","delayMs":270000,"ping":1,"tokens":84210,"idleMs":270400,"running":2,"policy":"orchestrator-aware","piAction":"warm","action":"warm","reason":"running-children","warmCost":0.0421,"missCost":0.5263,"continuation":0.15}
{"v":1,"ts":"2026-11-03T12:24:30.000Z","sessionId":"s-main2","arm":"010","design":"b4d458675108","kind":"warming-decision","provider":"anthropic","model":"claude-opus-5-5","role":"main","state":"running-parent","phase":"idle","retention":"1h","piTier":"short","delayMs":270000,"ping":1,"tokens":91877,"idleMs":270000,"running":1,"policy":"native","piAction":"warm","action":"stop","reason":"retention-1h-idle","warmCost":0.0459,"missCost":0.5742,"continuation":0.15}
```

## task-router/outcomes/YYYY-MM.jsonl

Written by the router, which is a package of its own
([pi-task-router](https://github.com/GRBurst/pi-task-router)); the router owns
the schema: every event and field, the join keys and the version rule are in
pi-task-router's `docs/outcome-log.md`. This file keeps what the readers here need.

- **Events**: `spawn`, `reroute`, `check`, `corrective`, `escalate`, `verdict`,
  `spotcheck` (task events, joined by `taskId` = the subagent's name), the
  events local mode adds: `force`, `hint`, `review`, `merge`, `plan`,
  `gatebypass`, and the events of version 2 (the router's `EVENTS_V2`):
  `session`, from 0.4.0 `profile`, `node`, `split`, `crossing`, from 0.5.0
  `refuse`, `lqueue`, `contact`, `ladder`, `quota`, `mqueue`.
- **Common**: `v` (int), `ts` (ISO), `event`, `taskId` (all required).
- **Join keys**: `spawn.sessionId` is the child's session id (the `sessionId`
  of the child's lines in `meter/`), `parentSessionId` the spawner's; `arm` on
  a spawn is a copy, at write time, of the parent session's arm in
  `experiments/assignments.jsonl`, written by routers before pi-economics
  M5b.2 only: since M5b.2 no extension reads pi-economics, a spawn carries no
  `arm`, and the analyses (`pi-analyse`, `meter-report --arms`) join the arm
  of the spawner's root assignment (up the `parentSessionId` chain); a spawn
  without one stays a task with no arm. `pi-analyse --check` requires none.
- **Contract copy**: `core/contract.ts` is this package's copy of the
  required fields. Its lists are the router's exports (`EVENTS_V2`,
  `ENUMS_V2`, `ARRAY_FIELDS_V2`, `FALLBACKS`, `ROLES`, `REASONS`, `TRIGGERS`, `TRIPS`,
  `FACTORS`) as data, `core/router-lists.json`: `nix run .#render` writes it
  from the pi-task-router input and the flake check `render-package` compares
  it, since this package ships without the router; a later router value is a
  render, not an edit. The router's `docs/outcome-log.md` wins; the copy is
  proven against the router's real writer by the flake check `log-contract`,
  and `pi-analyse --check` reports a line that breaks it.

### Version 2

From task-router 0.3.0 every line is `v: 2`; nothing else in a v1 event changes but a
`spawn` without `arm` (the router randomizes its own factors; a spawn's arm is
still joined from its root assignment). The readers keep reading `v` ≤ 1 lines as before.
What v2 adds, all checked by `pi-analyse --check`:

- **`session`**: a main session started (`taskId` = its session id): `profile`
  (`ENUMS_V2["session.profile"]`), `mainModel` (`""` when unknown), `startSet`,
  `routerVersion` (required), `localMembers` (E0's arm: `off` = the router routed no spawn
  of the session to a local member; a `forced` spawn may still run on one, so E0 analyses leave `forced` spawns out;
  absent outside E0), `arms`. A resume or a
  reload repeats the line: `core/sessions.ts` keeps the first line per session
  (by `ts`), and *Data quality* names a session whose lines disagree on
  `localMembers` (left out of E0).
- **`arms`** (any line): sorted `"<factor>=<level>"` of the router's `FACTORS`;
  an absent factor ran at its default (its first level). A cloud-first session
  carries it on its `session` line only, while E0 is drawn. From 0.7.0 and 0.8.0 (PE-5, PE-6) a line of a local-first node carries
  the factors of its request and node (E6–E10, E16), E14c/m/f/b and E15 on every line of the session, E11 on a ladder entry's lines,
  E17 on its review lines, E18 on a `spawn`; a factor that is off is absent, and a factor inert while the plans component is off
  (E16) is neither drawn nor listed.
- **`merge`** (a `merged` line): `base` (the target's tip before the merge, a
  sha), `target`, `repo` (a directory name), `repoId` (12 hex of the root
  commit): what finding a revert needs.

Task-router 0.4.0 (PE-2; local-first behind `localFirst.experimental`) adds, still at `v: 2`:

- **`profile`**: a session's routing profile switched (`taskId` = its session id): `from`, `to`, `by` (required; values
  `ENUMS_V2["profile.*"]`). The profile a session starts with is on its `session` line (`profile` now also `local-first`).
- **`node`**: a node of the work tree started, split or merged (`taskId` = the node id): `depth`, `fanout` (int ≥ 0), `kind`,
  `outcome` (`ENUMS_V2["node.*"]`), `tier` (the session's drawn tier; `inert` for an inert estimate), `profile` (required);
  `parent`, `class` optional.
- **`split`**: a node's split plan committed (`taskId` = `node`): `node`, `reason` (`ENUMS_V2["split.reason"]`), `children`,
  `depth`, `planLines` (int ≥ 0; all required). No plan text.
- **`crossing`**: a node reached 80 % or 100 % of its budget (`taskId` = `node`): `node`, `stage` (`80` | `100`), `lines`,
  `budget`, `estimate`, `tier`, `class`, `depth`, `kind` (`plan` only for a split above `planLines`), `turn`, `call`,
  `sinceStartMs` (all required; the enumerated ones by `ENUMS_V2["crossing.*"]`).
- **`review`** of the local-first gate (all optional): `class`, `classBy`, `tier`, `actualTier`, `reviewer`, `sample` (values
  `ENUMS_V2["review.*"]`), `binding`, `overCap`, `rereview` (bool), `of` (a string), `batch` (string[]). `attempt` reaches 3
  (two transient retries, on the same member: `fallback` `transient` on the last); from 0.8.0 it reaches 4 and 5: a qwen review of E17
  that fell back to the stratum's cloud reviewer writes a step of its own, `fallback` `local-unavailable` on that reviewer's line and on
  every later line, the last retry's too (never `transient`); qwen's own failure stays on qwen (attempt 2, `fallback` `error`). Roles `spot`,
  `fit`, `corrective`, `integration`, `steer` (E11), `plan-author` (E16); fallbacks `local-unavailable`, `transient` (the lists `ROLES`,
  `FALLBACKS`). `sample` (`inert`, `ungated`, `shadow`), `rereview`, `of`, `batch` are written by the router (for E17, from 0.8.0, `shadow` is
  a second, Opus review of a qwen review, with the shadowed review's arms; `of` names the shadowed review id).
- **`merge`** of the local-first gate (optional): `class`, `classBy`, `tier`, `actualTier` (`ENUMS_V2["merge.*"]`), `node`.
  `reviewId` may name an advisory `revise` (`review.binding: false`) or be absent (an inert merge, a failed advisory review).
- **`classBy`** (on `review` and `merge`) is a string[]: its keys are in the router's `ARRAY_FIELDS_V2`, so each item is one of
  the `ENUMS_V2` values (`[]` when no proxy fired).
- **`sessionId`** (optional) on `review`, `merge`, `plan`, `gatebypass`, `node`, `split`, `crossing`: the **main** session's id
  (absent when unknown), as on `hint`. A package child's `crossing` carries its main's id. *Router quality* links a review or
  merge to its session by it (link `logged`).

Task-router 0.5.0 (PE-3; E0 v2 in cloud-first, the rest local-first) adds, still at `v: 2`:

- **E0 v2** (`session`, `spawn`): a cloud-first session first started under 0.5.0 draws E0 per task chain, not per session:
  its `session` line carries `cloudOnlyShare` (the share, 0 < s ≤ 1) and no `localMembers` or `arms`. A routed `spawn`
  carries the counterfactual `planned` (the member the as-used plan picked), `localUp` (bool), `triggered` (bool: the plan
  picked a local member while it was up) and `estTokens` (int ≥ 0); a triggered spawn's chain is drawn, its `arms` holding
  `E0b=<level>` (the router's `FACTORS.E0b`: `as-used`, `cloud-only`). An E0 v1 session resumed under 0.5.0 keeps its
  per-session draw (`localMembers`, `arms`, now with `cloudOnlyShare`).
- **`refuse`**: a spawn whose E0b level applied and that was refused after it (`taskId` = the task), written instead of a
  `spawn` line so the unit stays in its arm: `kind`, `importance`, `ability`, `sessionId` (the main session's, `""` when
  unknown), `reason` (`ENUMS_V2["refuse.reason"]`), `triggered`, `arms` (required); `attemptOf`, `planned`, `localUp`,
  `estTokens` optional. No child, so no worker fields. Any other refused spawn writes no line.
- **`lqueue`**: a wait in the local queue (`taskId` = the waiting session's name, `"main"` or the child's): `waiter`,
  `waitedMs` (int ≥ 0), `outcome` (required), `holder` (optional; values `ENUMS_V2["lqueue.*"]`).
- **`mqueue`**: one queued `request_merge` (`taskId` = the node): `target`, `branch` (`""` for a lock released after a
  restart whose node is gone), `waitMs` (int ≥ 0), `outcome` (`ENUMS_V2["mqueue.outcome"]`; all required), `rereview`
  (bool). The `merge` reasons gain `conflict` and `aborted-queue`.
- **`contact`**: one contact the router made on a node's behalf (`taskId` = the node it is counted on): `node`, `kind`,
  `shape`, `member`, `model`, `class`, `tier`, `round` (int ≥ 1), `durationMs` (int ≥ 0), `outcome` (required; values
  `ENUMS_V2["contact.*"]`), `reviewId` (optional: the ticket's review, joining its `review` line). `model` is `""` for a
  member without a routed model (a hand-off's, a plan review's, a corrective's), `member` `""` for the `worker` contact
  of a spawn forced onto a model of no member.
- **`ladder`**: a node's escalation ladder took a step (`taskId` = the node): `node`, `step`, `reason`, `outcome`
  (required), `trip` (optional; values `ENUMS_V2["ladder.*"]`).
- **`quota`**: a usage window the router saw (`taskId` = the session it concerns, on a `fallback` the contact's id):
  `provider`, `source`, `kind` (required); `window`, `utilization` (a number, 1 = exhausted), `waitedMs`, `resetAt`,
  `outcome` (values `ENUMS_V2["quota.*"]`). A `threshold` carries its `utilization`, a `fallback` its `outcome`; an `end`
  of a quota-wait wait carries `waitedMs` only when quota-wait gave one. It is not the meter's quota-wait line
  (*Quota-wait lines*).
- **Router 0.8.1, `threshold` from a claim (a):** a rejected response whose `representative-claim` names a window (`five_hour`, `seven_day`, `seven_day_<family>`) but carries no reading of it is read as exhausted: a `threshold` line with `utilization` 1 and `resetAt` possibly the `retry-after` time (until the window's own reset, the unified reset, or `retry-after`). The `quota` schema is unchanged; the line is a derived threshold, not a reading, and reads as any other `threshold`.
- **`hint`**: the trips the router exports from 0.5.0 (`TRIPS`): `context-fold`, `uncached`, `budget-unsupported` and
  the local-first breakers `same-test`, `diff-apply`, `verify`, `turns` (`taskId` the package child's name, `verify`'s the
  node id), each entering the node's ladder.
- **`review`** of the local-first gate: `rereview`, `sample`, `of` and `batch` are written; `split.reason` gains `review`.

Task-router 0.6.0 (PE-4) adds no event, field or value (`router-lists.json` is unchanged). The legacy `mode: "local"` is read
as `profile: "local-first"`, so a session it starts is local-first: its `session` line says `profile: "local-first"` (a line
with `local-mode` stays valid and is in no table), it carries `arms` (and `cloudOnlyShare` in an E0 v2 session) and no
`localMembers: "on"`, and it enters the factor tables like any local-first session.
- **`sessionId`** (optional) on `lqueue`, `mqueue`, `contact`, `ladder`, `quota`: the main session's id, as on the
  0.4.0 lines.

Task-router 0.9.0 (qf) adds, still at `v: 2`, one optional field: `preferred` on a routed `spawn` (a member name, a settings
key, such as `qwen-fast`): the member the kind prefers (`profiles.<kind>.member`) among its worker leg's candidates. Absent on
ticket, forced and explicit spawns and when the kind prefers none; `preferred` ≠ `workerMember` is a preference that lost.
It is **post-treatment under E0** (a plan on E0's cloud table names no local member, so the cloud-only arm carries none): never
split or filter an E0 analysis by it; use `kind` or `planned`.

### Examples: outcome log v2

A cloud-first session drawn into E0's cloud-only arm and its repeat on a resume, one outside E0, a spawn without `arm`,
and a merge with what a revert needs (`test/logs-examples.test.ts` runs each through the contract).

```jsonl
{"v":2,"ts":"2026-11-30T09:00:00.000Z","event":"session","taskId":"s-main","profile":"cloud-first","mainModel":"anthropic/claude-opus-5-5","startSet":false,"localMembers":"off","routerVersion":"0.3.0","arms":["E0=cloud-only"]}
{"v":2,"ts":"2026-11-30T09:05:00.000Z","event":"spawn","taskId":"parser","cardHash":"0123456789abcdef","kind":"implement","workerTier":"T1","workerEffort":"high","sessionId":"s-parser","parentSessionId":"s-main"}
{"v":2,"ts":"2026-11-30T09:08:00.000Z","event":"session","taskId":"s-main","profile":"cloud-first","mainModel":"anthropic/claude-opus-5-5","startSet":false,"localMembers":"off","routerVersion":"0.3.0","arms":["E0=cloud-only"]}
{"v":2,"ts":"2026-11-30T09:10:00.000Z","event":"session","taskId":"s-plain","profile":"cloud-first","mainModel":"anthropic/claude-opus-5-5","startSet":false,"routerVersion":"0.3.0"}
{"v":2,"ts":"2026-11-30T09:30:00.000Z","event":"merge","taskId":"lm/parser","base":"0123abc","outcome":"merged","commit":"89abcde","nLines":42,"nFiles":2,"reviewId":"rv-9a8b7c6d","repo":"app","target":"main","repoId":"a1b2c3d4e5f6"}
```

### Examples: outcome log v2, task-router 0.4.0

One line per event 0.4.0 added and a review and a merge of the local-first gate (`test/logs-examples.test.ts` runs each through
the contract): a switch to local-first by `/profile`, a node started, the main's split of its parent, a size stage at 80 %, a
binding review with the classifier's proxies, and the merge it approved.

```jsonl
{"v":2,"ts":"2026-12-01T09:00:00.000Z","event":"profile","taskId":"s-main","from":"cloud-first","to":"local-first","by":"command","arms":[]}
{"v":2,"ts":"2026-12-01T09:02:00.000Z","event":"split","taskId":"auth","node":"auth","reason":"choice","children":2,"depth":0,"planLines":42,"sessionId":"s-main","arms":["E2=small"]}
{"v":2,"ts":"2026-12-01T09:03:00.000Z","event":"node","taskId":"auth.login","parent":"auth","depth":1,"kind":"leaf","fanout":0,"outcome":"started","tier":"small","profile":"local-first","sessionId":"s-main","arms":["E2=small"]}
{"v":2,"ts":"2026-12-01T09:20:00.000Z","event":"crossing","taskId":"auth.login","node":"auth.login","stage":80,"lines":64,"budget":80,"estimate":60,"tier":"small","class":"standard","depth":1,"kind":"code","turn":12,"call":31,"sinceStartMs":960000,"sessionId":"s-main","arms":["E2=small"]}
{"v":2,"ts":"2026-12-01T09:30:00.000Z","event":"review","taskId":"rv-0a1b2c3d","role":"merge","member":"opus","model":"anthropic/claude-opus-5-5","outcome":"approve","attempt":1,"durationMs":120000,"findings":0,"blocking":0,"commit":"89abcde","branch":"lm/auth.login","class":"elevated","tier":"small","actualTier":"standard","reviewer":"opus","binding":true,"classBy":["public-api"],"sessionId":"s-main","arms":["E2=small"]}
{"v":2,"ts":"2026-12-01T09:30:05.000Z","event":"merge","taskId":"lm/auth.login","outcome":"merged","commit":"89abcde","nLines":70,"nFiles":3,"reviewId":"rv-0a1b2c3d","base":"0123abc","target":"main","repo":"app","repoId":"a1b2c3d4e5f6","class":"elevated","tier":"small","actualTier":"standard","node":"auth.login","classBy":["public-api"],"sessionId":"s-main","arms":["E2=small"]}
```

### Examples: outcome log v2, task-router 0.5.0

The router's E0 v2 example and one line per local-first event 0.5.0 added (`test/logs-examples.test.ts` runs each through
the contract). A cloud-first session first started under 0.5.0, its `session` line with the share and no `localMembers` or
`arms`: spawn `t1` was triggered (the as-used plan picked the local member while it was up) and its chain drawn cloud-only,
`t2`'s plan picked a cloud member (not triggered, no arm), and `t3`, triggered and drawn cloud-only while every cloud member
was down, was refused (a `refuse` line in its arm). Then a local-first session: a child that waited for the main in the
local queue, its node's ladder entering a hand-off after a `same-test` breaker, the hand-off's contact (its member has no
routed model: `model: ""`), quota-wait's end of a 5-hour wait as the router saw it, and a merge-queue lock held at a
shutdown and released at the next start, its node gone (`branch: ""`).

```jsonl
{"v":2,"ts":"2026-12-03T09:00:00.000Z","event":"session","taskId":"s-main","profile":"cloud-first","mainModel":"anthropic/claude-opus-5-5","startSet":false,"routerVersion":"0.5.0","cloudOnlyShare":0.5}
{"v":2,"ts":"2026-12-03T09:01:00.000Z","event":"spawn","taskId":"t1","cardHash":"988975daea7ef376","kind":"implement","workerTier":"haiku","workerEffort":"medium","workerMember":"haiku","workerModel":"anthropic/claude-haiku-5-5","planned":"qwen-local","localUp":true,"triggered":true,"estTokens":4200,"sessionId":"s-t1","parentSessionId":"s-main","arms":["E0b=cloud-only"]}
{"v":2,"ts":"2026-12-03T09:05:00.000Z","event":"spawn","taskId":"t2","cardHash":"74e46dd9f1e7dcc2","kind":"lookup","workerTier":"T1","workerEffort":"high","workerMember":"sonnet","workerModel":"anthropic/claude-sonnet-5-5","planned":"sonnet","triggered":false,"estTokens":900,"sessionId":"s-t2","parentSessionId":"s-main"}
{"v":2,"ts":"2026-12-03T09:20:00.000Z","event":"refuse","taskId":"t3","kind":"implement","importance":"normal","sessionId":"s-main","reason":"no-member-up","ability":"write","planned":"qwen-local","localUp":true,"triggered":true,"estTokens":4200,"arms":["E0b=cloud-only"]}
{"v":2,"ts":"2026-12-03T10:00:00.000Z","event":"lqueue","taskId":"auth.login","waiter":"child","holder":"main","waitedMs":42000,"outcome":"granted","sessionId":"s-lf"}
{"v":2,"ts":"2026-12-03T10:30:00.000Z","event":"ladder","taskId":"auth.login","node":"auth.login","step":"handoff","reason":"breaker","trip":"same-test","outcome":"started","sessionId":"s-lf"}
{"v":2,"ts":"2026-12-03T10:50:00.000Z","event":"contact","taskId":"auth.login","node":"auth.login","kind":"handoff","shape":"open","member":"agent","model":"","class":"standard","tier":"small","round":1,"durationMs":1200000,"outcome":"done","sessionId":"s-lf"}
{"v":2,"ts":"2026-12-03T12:00:19.000Z","event":"quota","taskId":"main","provider":"anthropic","window":"5h","source":"quota-wait","kind":"end","waitedMs":1800000,"resetAt":"2026-12-03T12:00:00.000Z","sessionId":"s-lf"}
{"v":2,"ts":"2026-12-03T13:00:00.000Z","event":"mqueue","taskId":"auth.session","target":"lm/auth","branch":"","waitMs":0,"outcome":"aborted","sessionId":"s-lf"}
```

### Examples: outcome log v2, task-router 0.9.0

A kind that prefers a member (`profiles.<kind>.member`, cloud-first) writes its name as `preferred` on the routed spawn.
`t1` started on the preferred member; `t2`'s preference lost (its server was busy until `queueMaxSec`), so it started elsewhere.
`preferred` is post-treatment under E0: a plan on E0's cloud table never names a local member, so a cloud-only unit carries none.

```jsonl
{"v":2,"ts":"2026-12-12T09:01:00.000Z","event":"spawn","taskId":"t1","cardHash":"988975daea7ef376","kind":"mechanical","workerTier":"qwen","workerEffort":"high","workerMember":"qwen-fast","workerModel":"local/qwen-fast","preferred":"qwen-fast","planned":"qwen-fast","localUp":true,"triggered":false,"estTokens":900,"sessionId":"s-t1","parentSessionId":"s-main"}
{"v":2,"ts":"2026-12-12T09:05:00.000Z","event":"spawn","taskId":"t2","cardHash":"74e46dd9f1e7dcc2","kind":"mechanical","workerTier":"haiku","workerEffort":"medium","workerMember":"haiku","workerModel":"anthropic/claude-haiku-5-5","preferred":"qwen-fast","waitMs":300000,"sessionId":"s-t2","parentSessionId":"s-main"}
```

### Examples: task-router local mode

One line per event that local mode added (`test/logs-examples.test.ts` runs each through the contract): a
`/force` set by the command, a hint to the main session, a ticket `spawn` of a merge overseer and its `review`, the
rejected `request_merge`, a main branch moved outside the gate, and a plan approved by `plan_request`.

```jsonl
{"v":1,"ts":"2026-11-02T09:00:00.000Z","event":"force","taskId":"","action":"set","source":"command","model":"anthropic/claude-sonnet-5-5","effort":"high"}
{"v":1,"ts":"2026-11-02T09:01:00.000Z","event":"hint","taskId":"main","trip":"identical-call","stage":"hint","count":3,"sessionId":"s-main"}
{"v":1,"ts":"2026-11-02T09:02:00.000Z","event":"spawn","taskId":"ovs-merge-1","kind":"overseer","ticket":"merge","workerTier":"T2","workerEffort":"high","workerMember":"opus","workerModel":"anthropic/claude-opus-5-5","sessionId":"s-ovs-merge-1","parentSessionId":"s-main"}
{"v":1,"ts":"2026-11-02T09:05:00.000Z","event":"review","taskId":"rv-1a2b3c4d","role":"merge","member":"opus","model":"anthropic/claude-opus-5-5","outcome":"revise","attempt":1,"durationMs":180000,"findings":2,"blocking":1,"commit":"0123abc","branch":"lm/parser"}
{"v":1,"ts":"2026-11-02T09:05:01.000Z","event":"merge","taskId":"lm/parser","outcome":"revise","commit":"0123abc","nLines":42,"nFiles":2,"reviewId":"rv-1a2b3c4d"}
{"v":1,"ts":"2026-11-02T09:10:00.000Z","event":"gatebypass","taskId":"main","from":"0123abc","to":"4567def","repo":"app"}
{"v":1,"ts":"2026-11-02T09:20:00.000Z","event":"plan","taskId":"parser","action":"approve","nTasks":4,"reviewId":"rv-5e6f7a8b"}
```

### Older lines: the old → new mapping

Lines written before the router named its models and levels carry tiers and route labels only (the router's change is dated
2026-10-17; a log's first line with the new fields can be days later, and the lines between are label-only). Readers map them with
`levelsOfLine` (`core/levels.ts`), which returns a line with the fields of the router's outcome log as written. The tables below are
data, `core/legacy-routes.json` (`models`, `levels`, `chain`), read for a line **without those fields**, whatever its `ts`: a spawn
with neither `ability` nor `workerModel`, an escalate with none of `ability`, `fromModel`, `toModel`, a reroute for the model it
does not name (per field: `fromModel`/`toModel` as written, else the label mapped). A line that has them yields the models and levels
it carries (`workerModel`, `fromModel`, `toModel`, `workerLevel`, `fromLevel`, `toLevel`), or none, and is never mapped from a label.

| old `spawn` | `ability` | `level` (from `base`) | `workerLevel` | `workerModel` |
| --- | --- | --- | --- | --- |
| kind `scout`/`review` | `read` | `qwen`/`qwen-draft` → 0, `T1` → 2, `T2` → 3 | same map on `workerTier` | below |
| any other routed kind | `write` | `qwen` → 0, `qwen-draft` → 0 + `draft`, `T1` → 1, `T2` → 2 | same map | below |
| `unrouted` | – | – | – | the reason `model …` |

`workerModel` of an old spawn: `T1`/`T2` → `anthropic/claude-sonnet-5-5`/`anthropic/claude-opus-5-5`; `qwen` →
by its chain reason: `qwen chain: local` → `llama/qwen3.8`, `qwen chain: cloud` →
`openrouter/qwen/qwen3.8-27b:free`, `qwen chain → Sonnet: …` → Sonnet; a v0 line without a chain reason →
unknown. `startEffort`: `workerEffort`, except `qwen chain → Sonnet: …` → `high`. `levelsOfLine` also returns
`ranModel`: the model after the task's last `reroute` (its `to` mapped as below), else `workerModel`.

| old line | `ability` | `fromLevel`, `toLevel` | `fromModel`, `toModel` |
| --- | --- | --- | --- |
| `escalate` | that of the spawn named by `attemptOf` | `local`/`cloud` → 0, `T1` → 1 (read 2), `T2` → 2 (read 3); `"?"` → the failed spawn's `workerTier` on the same map | `local` → `llama/qwen3.8`, `cloud` → the free model, `T1`/`T2` → Sonnet/Opus; `"?"` → unknown |
| `reroute` | – | – | same map |

## experiments/assignments.jsonl

Rows of the v1 engine (v0, v1):

| field | type | required | meaning |
| --- | --- | --- | --- |
| `v` | int | yes (v ≥ 1) | schema version |
| `ts` | ISO time | yes | assignment time (session start) |
| `sessionId` | string | yes | root session |
| `arm` | string | yes | arm id: one `+`/`-` per factor in `factors` order |
| `design` | `"v2"` \| `"v3"` \| `"v4"` | v ≥ 1 | design version; absent = v1 (5 factors) |
| `mode` | `off` \| `explore` \| `exploit` | yes | selection mode |
| `flags` | object | yes | factor → value of the arm |

Designs: **v1** — 5 factors `warmPolicy`, `mainCacheTtl`, `foldHint`, `maskOnCold`,
`freshOnCold` (2^(5-1), 16 arms, 5-character ids, baseline `-----`). **v2** — v1 plus
`delegationRule` (2^(6-2), 16 arms, 6-character ids, baseline `------`). A row without
`design` is v1 when its arm has 5 characters, v2 when 6. Resumed sessions keep their
first row (no second row).

**v3** (T8.10) — the same six factors, arms (6-character ids, baseline `------`) and
fraction as v2, but the meaning of `foldHint` = `cache-aware` changed: it then also added a
paragraph to the system prompt. A resumed v2 session keeps its v2 row, arm and flags. Arm ids
repeat across v2 and v3, so **a meter line's design is its root session's assignment row,
never its arm id**; `pi-analyse` therefore keeps v2 and v3 in separate experiment tables (and
separate guard/kill-switch figures) and never pools them.

**v4** — 3 factors `warmPolicy`, `mainCacheTtl`, `maskOnCold` (the full 2^3, 8 arms,
3-character ids, baseline `---`). `foldHint` went with infinite-context's fold hint;
`freshOnCold` and `delegationRule` are the task router's levers and no factors any more.
The v1 engine's last assignments carried `design: "v4"`; resumed v1–v4 sessions keep their rows, arms
and flags (the v2 engine never counts them in its blocks). A row without
`design` whose arm has 3 characters counts as v4.

A v4 boundary: 0.7.0 changes the idle warming of the `mainCacheTtl = 1h` arms (both `warmPolicy` levels): an idle session
whose requests carry the 1 h lifetime gets no idle pings any more (`retention-1h-idle`, *Warming decision lines*). The design
id `b4d458675108` stays (it hashes levers and levels only), so the two periods are one design: analyse them separately.
(0.14.0 moves the same rule to streaming 1 h sessions, `retention-1h-streaming`: the streaming pings of a `childCacheTtl = 1h`
child or a 1 h main stop. The first `retention-1h-streaming` line can come later than the switch: only a streaming 1 h decision
writes one, and a session must stream about 4.5 minutes for that; the switch lies between the last streaming 1 h line with another
reason and that line, and the 0.14.0 deploy date is exact. The `mainCacheTtl = 1h` arms of v4 change again, so split there too.) The
boundary is the day 0.7.0 first ran here, not its tag date (`2026-12-07`, the earliest possible day): the first
`warming-decision` line of your meter (only 0.7.0 or later writes them),
`jq -R -r 'fromjson? | select(.kind=="warming-decision") | .ts[0:10]' ~/.pi/agent/meter/*.jsonl | sort | head -1` = D. Analyse
`pi-analyse --until <D − 1 day>` and `pi-analyse --since <D + 1 day>`: D itself mixes both (and a pi started before the
switch keeps the old rule until it restarts).

A v4 caveat (0.3.0 to 0.3.2, fixed in 0.3.3): with `maskOnCold` on, a session with
infinite-context folds had its first request on a cold cache stopped (infinite-context's
`ProjectionMismatchError`; cache-lifecycle masked before the fold overlay). Continued, it sent
its requests without its folds, at their full size, until pi restarted or reloaded it. The arms
with `maskOnCold` on hold such sessions, ended early or continued unfolded: their cost in that
data is biased upward.

### Assignments v2

The experiments engine v2 (redesign M5b.1, §5.4, §7.3) writes one `v: 2` row per main
session at its first `session_start`, eligible or not; children get none (they inherit their
parent's assignment). A resumed or reloaded session reuses its row (the session's custom entry
`pi-economics:assignment`); a forked one is a new session with a row of its own. A model switch
later in the session changes nothing (intention to treat).

Children and `eligible`: the unit is the main session. On the extensions' internal channel
(`pi-economics:levers:v1`), a child's `Assigned.eligible` is its root unit's (with its `design`,
`stratum`, `arm`, `factors`): the child runs its root's arm. A child's levers line says whether
the session is a unit of its own, so it is `false` there.

| field | type | required | meaning |
| --- | --- | --- | --- |
| `v` | `2` | yes | schema version |
| `ts` | ISO time | yes | assignment time (session start) |
| `sessionId` | string | yes | main session |
| `design` | string | eligible; with `stratum` | the stratum's design id: 12 hex of the design's content (levers, levels, generators) |
| `mode` | `off` \| `explore` \| `exploit` | yes | selection mode |
| `eligible` | boolean | yes | the session takes part: a main whose model at session start matched a stratum, `mode` not `off`, an arm left enabled, and every gating lever (infinite-context's nudge) of the stratum's design loaded and settable for its model: one failing makes the session ineligible whatever its other factors (a partial design would break the factorial) |
| `reason` | string | no; ineligible rows only (an eligible row with one fails the contract) | why a session that matched a stratum was not drawn: a gating lever's target is not loaded, or no level can be set for the model (infinite-context: the matched rule has no range; the reason says so). Not a refusal: such a session has no arm, no levers line state and is in no refusal rate |
| `stratum` | string | eligible | the first stratum (setting `strata`, default: one per billing class) the model matched |
| `arm` | string | eligible only | one bit per factor in factor order, `1` = the high level (`""` for a stratum without factors) |
| `factors` | object | eligible only | factor name → `{ "lever": "<target>.<name>", "assigned": <level> }` |
| `parentSessionId` | string | no | not written by the engine (children have no row); only on the channel's `Assigned` of a child |

Every row with an `arm` names its `design`: a design id never looks like `"v4"`, so a
3-character arm is never taken for design v4. Explore draws permuted blocks per design and
stratum (`experiments/blocks.json`); exploit samples the design's posterior in its stratum.

```jsonl
{"v":2,"ts":"2026-11-13T09:00:00.000Z","sessionId":"s-main","design":"b4d458675108","mode":"explore","eligible":true,"stratum":"api","arm":"010","factors":{"warmPolicy":{"lever":"cache-lifecycle.warmPolicy","assigned":"native"},"mainCacheTtl":{"lever":"cache-lifecycle.mainCacheTtl","assigned":"1h"},"maskOnCold":{"lever":"cache-lifecycle.maskOnCold","assigned":"off"}}}
{"v":2,"ts":"2026-11-13T09:30:00.000Z","sessionId":"s-local","design":"66bba6ce507d","mode":"explore","eligible":true,"stratum":"local","arm":"1","factors":{"nudge":{"lever":"infinite-context.nudgeAtTokens","assigned":0.75}}}
{"v":2,"ts":"2026-11-13T09:45:00.000Z","sessionId":"s-fixed","design":"66bba6ce507d","mode":"explore","eligible":false,"reason":"infinite-context.nudgeAtTokens: no level can be set for the session's model (the matched rule has no range)","stratum":"local"}
{"v":2,"ts":"2026-11-13T10:00:00.000Z","sessionId":"s-off","design":"b4d458675108","mode":"off","eligible":false,"stratum":"api"}
{"v":2,"ts":"2026-11-13T11:00:00.000Z","sessionId":"s-other","mode":"explore","eligible":false}
```

### Bench assignment

The bench (redesign §10, M9) writes `<agentDir>/experiments/assignment.json` into a factor arm's per-run agent dir: the run's
arm, so the experiments engine adopts it at the main session's first `session_start` instead of drawing (whatever its mode).
The engine turns it into the usual v2 row, entry and channel state (`stratum` `bench`); a file that is not a v 1
assignment is ignored with a warning. Pi process levers named in `factors` are read back from the effective settings
(`pi.compaction.enabled`, `pi.compaction.reserveTokens`, `pi.compaction.keepRecentTokens`; tier `seed`).

| field | type | meaning |
| --- | --- | --- |
| `v` | `1` | schema version of this file |
| `design` | string | 12 hex: the content id of the arm's levers and their levels over every arm of the bench |
| `stratum` | `"bench"` | |
| `arm` | string | the bench arm's name (`orch-+-+`, an `arms.json` name) |
| `factors` | object | factor name → `{ "lever": "<target>.<name>", "assigned": <level> }` (router factors: `task-router.<name>`) |

```json
{"v":1,"design":"0123456789ab","stratum":"bench","arm":"orch-compact","factors":{"routing":{"lever":"task-router.routing","assigned":"on"},"pi.compaction.reserveTokens":{"lever":"pi.compaction.reserveTokens","assigned":8000}}}
```

## guards/events.jsonl

| field | type | required | meaning |
| --- | --- | --- | --- |
| `v` | int | yes (v ≥ 1) | schema version |
| `ts` | ISO time | yes | event time |
| `sessionId` | string | yes | session |
| `arm` | string | when the root has an assignment | the session's arm |
| `design` | string | with an arm of the v2 engine | the arm's design id (experiments' corrections and ratings) |
| `event` | `correction` \| `rating` \| `peek-after-mask` | yes | user correction right after an assistant turn (regex), `/rate N`, `context_peek` after cache-lifecycle masked tool output |
| `value` | int 1–5 | `rating` | the rating |

## experiments/state.json

`{ "disabled": string[], "posterior": { <arm>: { "mean": −$/active h, "sd": number } }, "reasons": { <arm>: string } }`.
Disabled arms stay disabled until the file is edited. These flat keys belong to the v1–v4
designs (arm ids like `-+-`). The v2 engine reads, and `meter-report --posterior` and
`pi-analyse --apply` write, `designs.<design id>.<stratum>`
= `{ "posterior": { <arm>: { "mean", "sd" } }, "disabled": [<arm>], "reasons": { <arm>: string } }`
(one entry per design and stratum, never pooled: the kill switch and the posterior use that stratum's
units alone; `disabled` only grows, `posterior` is rewritten, `reasons` is merged; other designs, strata
and keys stay). The engine reads it at session start (exploit samples from `posterior`; no arm in
`disabled` is assigned; with every arm disabled the session is ineligible). A v2 arm is never
written to the flat keys. The posterior is API-eq $ per active hour: a stratum whose objective is not `apiUsd` (`wallMs`, `localCost`, `points*`, `cashUsd`) has no estimator yet, so its `posterior` is `{}` and the engine draws from the blocks; the kill switch does not depend on the objective.

`experiments/blocks.json`: `{ "<design id>/<stratum>": { "queue": [<arm>] } }`, the arms
left in each explore block (refilled with a shuffle of the enabled arms when empty). A block whose `queue` is no list of
strings is rebuilt (the user is told once); each writer renames its own temporary file over it.

## Analysis (`pi-analyse`)

How the report derives its numbers from the logs above (the report itself says what each
table is; this is what a reader of the raw files needs to reproduce them).

- **Root session** = `parentSessionId ?? sessionId` of a meter line; the unit of the
  experiment. Active hours = gaps below 30 min between its non-warming requests.
- **Quota per root.** The account's quota is shared by every session, so a root's `q5h`/`q7d`
  use is attributed, not summed: all non-warming meter lines of all roots form one timeline;
  each rise between consecutive readings (same `<key>Reset` window, less than 30 min apart,
  measured against the window's running maximum so stale interleaved readings count once)
  is split between the roots that made requests in (previous reading, this reading],
  proportional to their `costUsd` there (equally when all cost 0). Σ over roots = the
  account's rise seen between pi requests (the `q5h`/`q7d` %/active hour rows of *Fleet*; the report no longer shows it as a share of the account's quota: its denominator was only seen through pi's own requests); a lone root gets
  the full rise, two identical parallel roots half each. A root without any reading has no
  quota figure. 1 % steps make per-root figures coarse; they are fair only over many steps.
- **Designs v2 and v3** are analysed alike (same factors) but as separate tables, v4 (its own
  three factors) in a third: a unit
  (root session) belongs to the design named by its root's first assignment row (arm length
  when there is none); guard events and verdicts are attributed the same way (spawn events by
  their `parentSessionId`) before they are keyed by arm. `--apply` writes one posterior per arm id,
  from the newest design.
- **Fold ledger** (*Cache*, Claude models only). A **fold** = a turn request whose prompt
  (`input + cacheRead + cacheWrite`) is below 80 % of the previous turn request's in the
  same session (compaction lines are no part of it, *Compaction lines*) (the rule of the *after folds* split). For each fold:
  - **R** = prompt before − prompt after (tokens removed);
  - **K** = the fold request's `cacheWrite` − the session's *typical write*, floored at 0; typical write
    = median `cacheWrite` of the session's non-first turns that are neither folds nor after a cold
    gap (0 without such turns); **K = 0** when the fold request itself follows a cold gap (the
    cache had to be rewritten anyway: "cold fold, no extra cost");
  - **cold gap** = ≥ the TTL in force after the session's previous request (warming included): 60 min after a
    request with `cacheWrite1h` > 0 (a child with `childCacheTtl` = `1h` too) or a main session's in a
    `mainCacheTtl` = `1h` arm, else 5 min (a read-only request counts 5 min);
  - **n** = requests (warming included, they read the prompt too) after the fold until the session
    ends or the next cold gap;
  - **r, w** = the model's cache read and write price per token, derived from the lines: input price
    `p = Σ costUsd ÷ Σ (input + 0.1·cacheRead + 1.25·(cacheWrite − cw1h) + 2.0·cw1h + 5·output)` over the model's lines
    with a cost (the same Anthropic ratios the *Token components* table uses; `cw1h` = the line's 1 h writes, see *Analysis: cache misses*),
    `r` = the model's read ratio × `p` (0.1 by default, 0.05 for Opus 5.5 and Sonnet 5.5), `w = 1.25·p` (5-minute write), `w1h = 2.0·p` (the fold request's 1 h share of its writes is paid at `w1h`).
    A model without a priced line contributes no folds.
  - **savings** = n·R·r (cache-read $ the shrunken prompt saved); **rewrite** = K·(w − r) (the K
    tokens are written at w where they would have been read at r);
    **net = savings − rewrite = n·R·r − K·(w − r)** exactly. Break-even depth K/R = n·r/(w − r) ≈ n/11.5.
  - The report gives count, Σ net, the share of folds with net < 0, and the same by K/R bucket
    (< 0.25, 0.25–0.5, 0.5–1, 1–2, ≥ 2), by design + `foldHint` level (v2 and v3 apart; v4 has none: `v4 –`) and by model.
  Counterfactual by construction: each fold is valued alone, as if nothing else changed
  (output, tool use and the task path stay the same; the unfolded prompt would have been read at r).
  Folds of one session overlap in `n`; the sums are therefore a per-fold ledger, not a total saving.
- **Delegation per profile × tier.** Profile = `spawn.kind`, tier = the model the task ran on (*Analysis: router observation*).
  Verdicts, checks and escalations join the spawn by `taskId` (an `escalate` event counts
  for the tier it escalated from and the kind of the spawn named by `attemptOf`); $ per
  accepted task = the child subtree's cost (`parentSessionId` chain) of the judged tasks ÷
  the accepted ones. Spawns with `unresolved: true` and spot-check review children
  (`reviewOf` on the spawn or its verdict) are counted but left out of every
  routing-quality figure.
- **Randomized comparison.** See *Analysis: router observation*.
- **Spot-check agreement.** See *Analysis: router observation*.
- **Levers** (*Levers lines*). Units = the sessions with a line of the meter log in the period (a request or a levers line), each with its last levers line up to the
  period's end (one written before the period counts: levers lines are written on change only). Per lever: the sessions, the
  distribution of `v` (the four most frequent values), the sources and the read-backs; refusal rate = refused ÷ assigned; only adoption fails
  count as refused: a seed-tier rule with no range (`s: "fixed"`) is not a refusal of the add-on and has its own column "rule has no range" (a factor whose add-on fails, refused in > 20 % of its sessions, points at a broken add-on). In a session where infinite-context disables compaction
  (`pi.compaction.enabled` `false`, `ext`) the other `pi.compaction.*` levers are inert and left out.

### Analysis: cache misses

The *Cache* section (Claude models only: Anthropic's explicit prompt caching; local and other providers cache differently and are not
modelled here) and `meter-report`'s "miss share" read the request lines of one session at a time. The **branch** of a session = its
`turn` and `warming` lines without `status: "error"` in `ts` order; every line is the "previous request" of the next, but a warming
request is no row of its own (it only refreshes the prefix).

- **Cached** after request *i*: `cacheRead + cacheWrite` (its `input` is the tail after the last cache breakpoint, never cached).
  **Prompt** = `input + cacheRead + cacheWrite`.
- **Growth** ("new context") = `min(cacheWrite_i, max(0, cached_i − cached_{i−1}))`: what the request wrote because the context grew; the
  first request's whole write. Not avoidable. `cacheWrite_i − growth_i` is the **rewrite**.
- **Miss** (prefix lost) = `max(0, min(cached_{i−1}, prompt_i) − cacheRead_i)` tokens: what the previous request left in the cache and this
  one did not read. Only a miss is avoidable. (The design's formula says `prompt_{i−1}`; that counts the previous input tail as lost every
  time: on the author's live log 79 808 of 79 846 steady-state steps would be "misses" of a few tokens.)
- **Cause** of a miss, the first that holds: `ttl` — the gap is longer than the TTL in force after the previous request: it runs from
  the latest send before the request (warming included) to the request's own send, a send being `ts − durationMs` (meter v2; `ts` on
  lines without `durationMs`), so a long response does not age the prefix it read; the TTL is 1 h if that line has `cacheWrite1h` > 0
  or is a main session's in an arm with `mainCacheTtl` = `1h`, else 5 min; `fold` — the prompt fell below 80 % of the previous
  request's (the fold rule of the other tables; real fold and compaction entries live in session files, not in the meter log);
  `model` — the model changed (its own cache); `prefix` — the system state changed: the line's `systemHash` differs from the last
  one before it in the branch (system prompt, a prompt section or the tool list; v2 lines with `systemHash` only): the system state changed,
  which is no proof that the change cost the prefix (see the limits of `systemHash`); `other` — a prefix
  change inside the TTL that the meter lines do not show: a small fold or mask, an injected agent message, a system change on lines
  without a `systemHash`. A real cost (the lost prefix is paid at the write price), not noise; the session files hold the reason, the
  meter line does not.
- **Fold and cold-resume events** (the rows *after folds* / *after cold resumes*): a **cold resume** is a turn request after a gap beyond
  the TTL in force (above); a **fold** is a turn request whose prompt fell below 80 % of the previous request's, unless the gap came
  first (a cold fold is a cold resume). An event's **window** is its request and the next two turn requests of the branch, cut short by
  the next event, so no request is paid twice. **Premium** of an event = the sum over its window of `miss × (write − read price)`
  (the extra cost over reading what the cache lost). **Baseline** = the mean premium of the turn requests outside every window
  (not the first one) in the sessions that have an event of that kind, once per event; **net** = premium − baseline. The old
  rows charged the whole cost of the next three requests, with no baseline (about 1.6–2× too much on the author's log).
- **$** at the line's input price *p* (`costUsd` ÷ its tokens weighted by the model's ratios: read 0.1 (0.05 for Opus 5.5 and Sonnet 5.5), 5-minute write 1.25, 1 h write 2.0, output 5): a miss costs
  its tokens × (write − read) × *p*, new context its tokens × write × *p*. A 1 h write is a line's `cacheWrite1h` tokens (meter v2), or for a
  v1 line all of `cacheWrite` when the line is a Claude main session's (an Anthropic model or provider) in a `mainCacheTtl` 1h arm (an approximation: children, unless `childCacheTtl` = `1h` (v2 lines carry `cacheWrite1h`), and 5m arms write 5
  minutes).
- **1 h writes in `costUsd`.** pi 1.4 already charges 1 h cache writes at 2.0 × input in `costUsd`; the analyser's totals are the logged
  cost. Only the split of a cost by token component and the fold ledger's prices weigh 1 h writes 2.0 (they weighed every write 1.25).
- **miss share** (`meter-report`) = missed tokens ÷ `cacheWrite` tokens of the same requests; the old "rewrite share" counted every
  non-first write as a rewrite (94.7 % on the author's log, mostly ordinary growth).

### Analysis: warming by state

*Warming by state* (the last subsection of *Cache*; all providers) reads the period's warming-decision lines (*Warming decision
lines*) and the turn lines of their sessions. Without any decision line it says `Warming by state: not observable (no
warming-decision lines in the period).` (no cache-lifecycle, or before 0.7.0): never read as no warming.

- **Send** of a turn line = `ts − (durationMs ?? 0)`; aborted turns are left out.
- **End** of a decision *d* of session *s* = the time of *s*'s next decision when that one is *d*'s `ping` + 1 (the same run of
  pings), else *d*'s time + `delayMs` (270 000 when absent: pi's delay for 5 min).
- **Returned** = *s* sent a turn in (*d*'s time, its end]. **Hazard** = returned ÷ decisions: the return hazard of a ping, the share of
  questions after which the session came back before pi would ask again.
- Rows by `role`, `state`, `phase`, `retention` and ping (1 to 5, then `6+`), with the counts of `warm`, `stop` and `defer`.
  Turns after the period's end are not read: returned is undercounted at the period's end.
- **Resume after 1 h idle stops** (the second table; idle stops only, the `retention-1h-streaming` stops of 0.14.0 are not in it): for each decision with `reason` `retention-1h-idle` and `action` `stop`, the
  gap from *s*'s last send at or before the stop to its next send after it, in bands `≤60` (within the 1 h lifetime), `60–90`,
  `>90` min, `none` (no later turn in the period), `?` (no earlier turn in the period); rows by `role` and `state` with the stops and
  their share of the stops with a known gap or no resume (`?` left out, its share `–`). The trade-off of the 1 h rule: before it, a
  1 h main waiting on its children got a 5-minute ping until pi's 30-minute idle limit, which kept its cache up to about 30 min past
  the hour; the rule pays while the `60–90` band stays under about 12 % of those stops (more ⇒ report to the owner: the rule is one line of `packages/cache-lifecycle/core/warm.ts`). Without such stops the line
  `1 h idle stops: none in the period.`

The same by hand, per month or across files (the analyser's `ts` is the meter's clock; `jq` 1.6 or later):

```sh
jq -R -c 'fromjson? | select(.kind=="warming-decision") | {s:.sessionId, t:.ts, role, state, phase, retention, ping, action, reason, tokens}' ~/.pi/agent/meter/2026-12.jsonl
# reasons per month:
jq -R -r 'fromjson? | select(.kind=="warming-decision") | [.role,.state,.phase,.retention,.reason,.action] | @tsv' ~/.pi/agent/meter/*.jsonl | sort | uniq -c | sort -rn
# resume bands after 1 h idle stops (last turn send → next turn send; A3's break-even ≈ 12% in 60–90):
jq -R -n -r '[inputs | fromjson?] |
  def sec: .[0:19] + "Z" | fromdate;
  (map(select(.kind == "turn" and .aborted != true) | {s: .sessionId, x: ((.ts | sec) - ((.durationMs // 0) / 1000))})
   | group_by(.s) | map({key: .[0].s, value: map(.x)}) | from_entries) as $T
  | .[] | select(.kind == "warming-decision" and .reason == "retention-1h-idle" and .action == "stop")
  | (.ts | sec) as $d | ($T[.sessionId] // []) as $xs
  | ([$xs[] | select(. <= $d)] | max) as $last | ([$xs[] | select(. > $d)] | min) as $next
  | [.role, .state, (if $next == null then "none" elif $last == null then "?" elif $next - $last <= 3600 then "<=60"
       elif $next - $last <= 5400 then "60-90" else ">90" end)] | @tsv' ~/.pi/agent/meter/*.jsonl | sort | uniq -c
```

The resume recipe reads whole files, not a period: its `none` and `?` count turns outside the report's period too.

### Analysis: budget

The *Budget* section comes first in the report: the quota is the budget, not the comparison metric of experiments (those compare API-eq $
for cloud setups and the local cost for local ones). Quota arrives **in whole percent** (`q5h`, `q7d`; about 460–560 requests per 1 % step
in 2026-11) and is shared by every session, subagent and other client of the account, so no session or arm is charged quota points.

- **Window** = one provider's `q5h`/`q7d` reset period, identified by (provider, kind, `<key>Reset`); it starts 5 h or 7 d before its
  reset. Lines carry the readings; only a subscription provider has windows (`plans.<provider>.windows` names the kinds; without a plan
  whatever the lines carry). **Peak** = the highest reading. The **cap** was hit at the first reading of 100, else at the first
  rate-limit error after a reading of 99; **time to cap** = cap − window start, **lockout** = reset − cap (the quota stays at the cap
  until the reset). **Complete** = the window is over (a later line exists) and the log reaches back to its start.
- **$ of a window** = the API-eq $ of every line of the provider with `ts` in [start, reset) (all sessions, children and warming
  lines), split by token component (`input`, `cacheRead`, `cacheWrite` = 5-minute and 1 h writes together, `output`) with the model's
  price ratios (`core/analyse/prices.ts`: pi 1.4's registry, the `anthropic` provider's entries, the registry's price depends on the provider: Opus 5.5 and Sonnet 5.5 read at 0.05 × input; another provider's line, or a model without an
  entry uses read 0.1, write 1.25, 1 h write 2.0, output 5). **API-eq $** is the list price of the tokens, **cash $** what is charged
  (the API-eq $ of billing class `api`, else 0), **est. points** a calibrated β applied to a premium (*Analysis: cache misses*).
- **429 requests** = error lines that are rate limits (v1 `errorClass` `429`, v2 `errorKind` `rate_limit`); **retry wait** = Σ
  `retryWaitMs` of the window's lines (v1: pi-retry's totals, v2: pi's native retries), whatever failed. Both belong to the limit that was capped: the one whose highest reading of the current window (not yet reset) is at 99 or more at that line (both when both are; the 5-hour one when neither is: a short limit that is no cap), so a 7-day lockout is not counted in 5-hour windows. A window none of whose lines
  carries `retryWaitMs` shows **not observable**, never 0.
- **Calibration** (per provider and kind, complete windows only, at least 8): peak ≈ Σ β_c × $_c, a non-negative least-squares fit
  (NNLS, Lawson–Hanson; no intercept). Reported: β (points per API-eq $ of the component; 1 = the quota weighs a token as its list price
  does), centred R², σ, and **$/point** per window (window $ ÷ peak). Flags, never an automatic change: `r2` (R² < 0.8), `residual`
  (a window's residual > 3σ, σ = √(SSE ÷ (n − 4)); a single outlier can reach 3σ only from 14 windows on), `drift` (Σ$ ÷ Σpoints over the
  windows ending in the last 28 days against the 28 before differs by more than 15 %), `beta` (a component with ≥ 1 % of the $ whose β
  is outside [0.5, 2] × the $-weighted mean β). Below 8 complete windows the report says how many it has.
- **Spend** by billing class (a line's own `billing`, else its provider's plan, else `api`) and **local cost**. A request's interval is
  [`ts` − `durationMs`, `ts`]. **Request hours** = Σ `durationMs` of a provider's local requests (concurrent ones add up; what an experiment charges
  a unit); **machine hours** = the measure of the union of the intervals. **Local cost** = machine hours × the plan's hourly rate, in the
  rate's currency: the server runs one request at a time, so overlapping requests queue and the machine is busy once. A failed request (an
  `error` line with `durationMs`) occupies the machine and counts in both hours, but is no request; a warming line is none. Requests without
  `durationMs` are counted apart and add no time; a provider with a rate but no timed request, or without a rate, has **no cost** (the
  report says why, and shows the summed request time): never 0. **Queue share** = 1 − machine ÷ request hours (0 without time):
  above 0, local requests overlapped and queued, so an experiment's per-unit cost exceeds the share of machine time. **Per-model rows** (the
  q5 and q4 llama profiles are two model ids of one provider, so one rate): requests, request hours, output tokens, tokens per second
  (output ÷ `genMs` over the lines that carry it, else ÷ `durationMs`; the basis is shown) and the cost per 1M output tokens = the provider's
  rate × the model's request hours ÷ the output tokens of all its timed requests. **Prefix reuse** = Σ `cacheN` ÷ Σ (`cacheN` + `promptN`) over lines that
  carry both, else Σ `cacheRead` ÷ Σ (`input` + `cacheRead`). **Costs by currency**: the cash $ of the `api` class (USD) and each rate's currency, one row per
  currency; a **total** only when there is one currency, or every currency converts to USD with `currency.rates` (`"FROM/TO"`: 1 FROM = rate TO;
  the inverse of `"TO/FROM"` when only that is set; when both are set the direct one is used; never chained through a third currency); otherwise
  the currencies stay apart. A guessed class (a v1 line, no plan for its provider: counted as `api`) makes its **cash $** cell an
  upper bound (`≤ …`), and without any usable plan entry the report says *plans absent*.

A capped window as lines (the 5-hour window of reset 14:00 reached 97 %, then 100 % at 12:30; a request at 12:40 was rate-limited):

```jsonl
{"v":3,"ts":"2026-11-03T12:00:04.200Z","sessionId":"s-main","arm":"-+-","provider":"anthropic","model":"claude-opus-5-5","effort":"high","kind":"turn","billing":"subscription","input":12,"cacheRead":48000,"cacheWrite":1500,"cacheWrite1h":1500,"output":420,"costUsd":0.06,"status":200,"retries":0,"retryWaitMs":0,"durationMs":4200,"ttftMs":900,"q5h":97,"q5hReset":"2026-11-03T14:00:00.000Z","q7d":31,"q7dReset":"2026-11-07T00:00:00.000Z"}
{"v":3,"ts":"2026-11-03T12:30:00.000Z","sessionId":"s-main","arm":"-+-","provider":"anthropic","model":"claude-opus-5-5","effort":"high","kind":"turn","billing":"subscription","input":30,"cacheRead":49500,"cacheWrite":800,"cacheWrite1h":800,"output":510,"costUsd":0.05,"status":200,"retries":0,"retryWaitMs":0,"durationMs":5100,"ttftMs":1100,"q5h":100,"q5hReset":"2026-11-03T14:00:00.000Z","q7d":31,"q7dReset":"2026-11-07T00:00:00.000Z"}
{"v":3,"ts":"2026-11-03T12:40:00.800Z","sessionId":"s-main","arm":"-+-","provider":"anthropic","model":"claude-opus-5-5","effort":"high","kind":"turn","billing":"subscription","status":"error","retries":0,"retryWaitMs":0,"errorClass":"429","errorKind":"rate_limit","durationMs":300}
```

Window start 09:00, cap at 12:30: time to cap 3.5 h, lockout 1.5 h, peak 100, one 429 request, two requests.

**Quota waits** (after the quota windows): the period's quota-wait lines (*Quota-wait lines*), from the whole meter, one row per
provider, window, scope and final reset (an end's `resetAt`; a re-armed wait counts under the reset it ended at). **Waited** = the
measure of the union of the ended waits' intervals (wall time); **session time** = Σ `waitedMs` (concurrent sessions add up);
resumed and cancelled ends; **interrupted** = a start without an end in the period (a quit, a crash, or a wait still running at the
period's end), counted under its start's reset and never timed; skips by reason, a skip without a window in a row `?`. Without any quota-wait line the report says
*Quota waits: not observable*, never 0.

### Analysis: experiments

How the Experiment section (and `meter-report --arms`) turns meter lines into effects.

- **Unit and stratum.** A unit is a root session (above) of an armed design. Its **stratum** is the billing class of the root's first main-session
  request: the line's own `billing` (meter v2) when it has one, else its provider's entry in `plans` (`token-meter/settings.json`: `subscription`,
  `api`, `free`, `local`; a provider without a plan is `api`). A child's provider does not decide. Without a usable `plans` entry the report says
  "plans absent": a v1 unit is then in `api`.
- **Objective** per stratum, per active hour: `apiUsd` for the cloud classes (Σ of the root's `costUsd`, children and warming included); `localCost`
  for `local` (Σ `durationMs` ÷ 3 600 000 × the provider's plan rate over the root's local-billed lines, request hours: the Budget's machine hours are lower by the
  queue share; requests to other providers, e.g. cloud children, are not in it), `wallMs` (Σ `durationMs` of the main's lines) when no local plan has a rate; `experiments/settings.json` `strata.<class>.objective` overrides it (`apiUsd`, `cashUsd`, `localCost`,
  `wallMs`, `points5h`, `points7d`; `cashUsd` is not computed yet and reads "not measurable"). `points5h` / `points7d` = Σ over the root's requests of Σ_c β_c × the API-eq $ of
  component c, with the Budget's calibration of the request's provider and window kind (components under 1 % of the windows' $ are not identifiable and add nothing; no
  fit with at least 8 complete windows: not measurable). **Secondary column**: a unit's requests in another currency than its objective (a cloud-objective unit's local requests
  in the rate's currency; a `localCost` unit's cloud children in API-eq $) are shown per active hour by arm, converted into the objective's currency only with `currency.rates`.. Both timed objectives sum the lines that carry `durationMs`; a unit with none (a v1 line has no
  `durationMs`) has no objective, so a local stratum on v1 lines reads "not measurable". Lines without it (compactions, nested requests) add
  no time; the balance table shows the timed / untimed line counts.
- **Effect** of a factor in a stratum = ratio(high level) ÷ ratio(low level) − 1, ratio = Σ objective ÷ Σ active hours over the stratum's units at the
  level (a ratio of sums: a long unit weighs more than a short one, a $0 unit is not averaged in). Units under 0.05 active h (`MIN_HOURS`) are
  left out of the estimate; the balance table counts them. Strata are never pooled. The effects are marginal per factor and unadjusted: there is no interaction model (the earlier OLS table pooled the strata and was removed).
- **CI and power.** 2000 bootstrap draws, units resampled with replacement within each level, PRNG mulberry32 seed 1, percentiles 2.5/97.5. The
  minimum detectable effect is 2.80 × the sd of the bootstrap effects (α .05 two-sided, power .8). With fewer than 2 units at a level there is
  no CI and no MDE; an MDE of 0 (zero variance) reads "n/a"; bootstrap draws with a non-finite ratio are dropped and counted.
- **Balance table**: per stratum and arm, units over `MIN_HOURS`, their active hours, the units excluded, units without an objective.
- **Per-protocol** (v2 engine's strata): the units whose every factor lever has `rb = "confirmed"` in the root main's last
  levers line up to the period's end (its last: a lever refused after a model switch leaves the row; units without a levers line are left out), labelled a non-randomized comparison (units that kept the assignment are self-selected). When no unit has every lever confirmed, the row says so with the count ("0 of N units"), not "under 0.05 active h". **Refusal rate** per factor =
  units whose lever state is `refused` ÷ the stratum's units; above 0.20 the factor's add-on is flagged "broken add-on". A seed-tier refusal with `s: "fixed"` (the rule has no range: a fraction-level rule) is not a refusal of the add-on: it is counted in its own column "rule has no range" (with "after a confirmation" when a levers line of the unit had confirmed the lever earlier, the unit then switched to such a model). Only the other refusals (an extension's redraw, `s: "ext"`; a control or replace tier) flag it.
  **Context overflows** = count of lines with `errorKind = "context_overflow"` of the root ÷ its active hours, per arm.
  **Sensitivity (model switch)**: the effect again with each unit's objective over the requests whose billing class equals the class of
  the root's first main request; the report counts the units that used another class (a unit recorded `local` whose requests ran on a cloud provider counts as one too, when plans are configured: the start class can read subscription when the local requests errored); the sensitivity row's reason names the objective and the start class; for a `points5h`/`points7d` objective it reads "not measurable" (the account's quota is not split by billing class). A v1-engine design gets none of these.
- **Per arm** (`meter-report --arms`): for the v1–v4 designs pooled over the design's strata and the input of the flat kill switch and posterior; for a v2 design the pooled table is descriptive, the kill switch and posterior are per stratum (one table per design and stratum in `meter-report --arms`); $ per active hour; its fold and cold-resume columns are
  the premium above (*Analysis: cache misses*), per event.

### Analysis: router observation

The *Delegation & routing* section reads the router's outcome log (a spawn, its reroutes, checks, verdicts) and the meter lines of the
child sessions. It observes the router and decides nothing; the vocabulary of the outcome log (`workerTier`, `assigned`, `routeBase`, …)
is the router's, `core/contract.ts` its copy. A field the router does not write yet is read untyped and guarded: its absence is reported
as "not measurable", never as a number.

- **Task rows.** One per spawn (the last spawn of a `taskId`). A spawn with `reviewOf` (or whose verdict has `reviewOf`) is a **spot-check
  review**, one with `unresolved: true` an **unresolved** card; the others are **routed tasks**. Cost of a task = the `apiUsd` of its child
  session and every session below it (`parentSessionId` chain), warming included; a task without a child session id has no cost.
- **Tier = the model the task ran on** (B6), not the tier the router planned (`workerTier`, which the router keeps for its planned leg). The
  model is the router's own account, `ranModel`: `workerModel` (the model the child started on), replaced by the last `reroute`'s
  `toModel` (`levelsOfLine`, *Older lines*); else the model of the child's last request in the meter (`provider/model`, warming and error
  lines aside); else `(unknown)`. The report orders the models by the planned tier most of their tasks had (qwen, haiku, T1, T2), then by name.
- **Planned → executed matrix**: the routed tasks counted by (`workerTier`, model it ran on); a planned qwen that ran on another model is
  visible there only.
- **$ per accepted task** (B5), one function for the headline in *Cost* and every row of the tier table: the numerator is what the tasks of
  a population cost (the subtree of each, all its requests), whatever came of them; the denominator is the accepted tasks of the same
  population. Populations: **all** = every routed task, judged or not (the report's headline and the *all* row of the tier table; a task
  killed without a verdict is paid for by the accepted ones); **judged** = the routed tasks with a judged verdict (the cells of *By
  profile and tier*); **spot-check reviews** = the review children, a population of their own, never in the headline. A task without a child
  session has no cost and is in neither numerator nor denominator.
  **The headline was redefined; it is not comparable with the reports written before.** The old headline took the judged tasks' $ over
  the accepted ones, with spot-check reviews and unresolved cards in the population, so it read about the judged-only figure; a task
  killed or never judged (28% of the routed tasks on the author's log) cost money and counted for nothing. On that log the old headline
  read 4.13, the judged-only routed tasks give 4.21, and the new one reads 6.87 – 11.72 (357 accepted of 521 routed tasks): every routed
  task is paid for by the accepted ones, unjudged tasks count as zero yield, and the range is the unresolved cards' $ (excl. – incl.).
- **Unresolved cards** (B15): a spawn with `unresolved: true` (its card files did not resolve) says nothing about routing quality, so it is in
  no acceptance, profile or randomized figure and is never counted as accepted; but its child session cost real money. Its $ is in the
  **all** population's $ (the tier table, the headline) and shown in its own column, and `$/accepted` is a bound pair over the same
  accepted tasks: **lower** leaves the unresolved $ out, **upper** counts it. One number means no unresolved $.
- **Randomized comparison** (B14; "randomized by the router (ext)", the router's own experiment). The router sends a share of the spawns it
  would put on qwen to another tier: `assigned: "random"` with `routeBase` = the tier it computed. The pool is the profiles (`kind`) that
  have such a spawn, with `routeBase` qwen. Rows: the pool's **router-assigned** tasks (`assigned: "router"`), every one, whatever model
  ran it: the comparator of the ITT contrast; **ITT** = every task the router randomized, by assignment, whatever ran on; **pre-randomization**
  = the pool's planned-qwen tasks without `assigned` (lines from before 2026-10-04); and, descriptive only, the router-assigned and the
  randomized tasks by the model that ran them. Only ITT against the pooled router-assigned row is a randomized comparison; the other rows were
  chosen. The report names no model the reference or a fallback: which member runs a task (the first member when its slot is free,
  the next one after `waitMs`, an outage) depends on the pool, not on the draw, so splitting the control by it would compare
  unlike periods (on the author's log the fallback member, waiting ≈ 5 s, ran about half of them). A task that fell
  back is told by `workerMember`/`waitMs` on its spawn line, not by the model alone. The control
  still holds the tasks the router never drew (a pinned profile, a re-spawn): a marker on the spawn line that a task was in the draw (a router
  backlog item) would let the analyser drop them. A log in which no spawn carries `assigned` reads "ITT: not measurable". Acceptance
  and $/accepted of a row are over its judged tasks (bootstrap CI from 5 judged tasks on); unresolved cards and spot-check reviews are in no row.
- **Router factors** (Q4). The router randomizes some levers itself (local-first settings, delegation rules). When its spawn lines carry the level
  each task got, `factors` (the levers the router randomizes, nothing it pins): an object factor → level (a string, a finite number or a boolean; anything else is ignored), the report has one
  row per factor and level over the routed tasks that carry it: acceptance and $/accepted by assignment (intention to treat), labelled
  "randomized by the router (ext)". Nothing of it enters pi-economics' own experiment design. Without such lines the report says "router factors:
  not recorded". The router does not write `factors` yet (a router backlog item; the name is this reader's proposal).
- **Spot-check agreement** (B7). `requested` = tasks with a `spotcheck` event; `reviewed` = those whose review child the parent judged
  (the verdict event of the review task, with `reviewOf` = the original task) while the original's verdict at the draw (the last one at or
  before the `spotcheck` event) is judged, of which **drawn** = those that review a task with a `spotcheck` event (the others were not
  drawn: the parent asked for them); `pending` = requested without a review. The **agreement** compares the original's verdict at the draw
  with the **reviewer's own verdict on it**, the field `reviewerVerdict` (`accepted`, `partial`, `rejected`) of the review's verdict event (the spot-check reviewer's verdict on the child's diff; `verdict` on the same event stays the parent's verdict of the review child):
  agree = both accept or both do not, with Cohen's κ over the same two classes, which is **not estimable** when one rater never varies:
  a spot check is drawn from accepted tasks only, so the original is accepted at every draw and κ has no value on such a log (the report
  says "not estimable: spot checks are drawn from accepted tasks only"). The figure that remains is how often the reviewer does not accept
  an accepted original, shown beside the agreement. The parent's verdict of the review child is no part of it (it is `accepted` for 55 of 55 reviews on the
  author's log). The router does not write `reviewerVerdict` yet (a router backlog item; the name is this reader's proposal and changes here
  if the router names it differently): until it does the report says "agreement: not measurable", never a rate.
- **Qwen share of tasks** is the share of routed tasks *planned* on `qwen`; the report states no target for it.

### Analysis: router arms (PA-1)

The report's `## Router arms` (JSON `routerArms`) reads task-router ≥ 0.3.0's `session` lines (*Version 2* above); nothing is
inferred for older logs.

- **Unit** = a main session with a `session` line. Its **snapshot** is the first `session` line over the whole log (a session begun
  before `--since` keeps it); costs and tasks come from the period's lines. Parent links (`sessionId` → `parentSessionId`, from
  meter and spawn lines, whole log) give the session tree; cost of a session = the API-equivalent $ of the meter lines in its tree
  plus local hours × the provider's `plans` rate, converted with `currency.rates`. A forced spawn (a `forced: true` spawn, its
  subtree) is left out of E0 and the factor tables and counted on the `left out` line.
- **Listed.** A factor is analysed only in the sessions (session-unit factors) or tasks (child-unit factors, the spawn line's `arms`)
  that list it; an absent entry is never read as the default level. Sessions whose `session` lines disagree on `arms` are left out.
  A malformed `arms` entry (no `=`, or an empty side) is skipped; the `left out` line counts them on session and on spawn lines.
  Strata (`profile`) are never pooled.
- **Profile switches** (router 0.4.0: `/profile` writes a `profile` line). A session keeps the profile and the arms of its first
  `session` line, which stratum and tables read: its later work (E2 arms on later lines, local-first work after a switch from
  cloud-first) is counted under the start profile. A data-quality line (JSON `routerArms.switched`) lists the sessions of the
  tables with a `profile` line: their id and the profiles they ran in, in order. No stratum rule is applied yet (a decision of the
  analysis plan: start profile, or leave such sessions out of the factor tables).
- **Task** = a routed spawn with a verdict slot (no ticket spawn: a merge overseer or fixer has none; its cost stays in its session).
  Its cost is its child's subtree without the subtrees of routed tasks nested in it: each nested task is its own unit, and no line
  counts in two tasks.
  **Accepted** = the parent accepted it ∧ its last `check` line passed ∧ no spot review (`role: spot`, `of`: router fields not in 0.3.0)
  asked for a revision. Acceptance among **router-checked** tasks (a check or a spot review exists) is shown beside it.
- **$ not measurable.** When a table's local cost cannot be converted (no `plans` rate, no `currency.rates` entry, local requests
  without `durationMs`), its $ cells and $ ratios print "–": dropping local cost would make the arm using local members cheaper by
  construction. Acceptance cells stay.
- **E0** (cloud-first only): `E0=cloud-only` vs `E0=as-used` sessions, $/session, $/accepted and acceptance as ratios of sums with a
  95% cluster bootstrap (2000 draws, seed 1; sessions resampled, tasks only as sums inside them). Ratios as-used ÷ cloud-only carry the
  bootstrap's dropped draws. The G2 line reads the acceptance ratio's interval against 0.9 (lower bound ≥ 0.9 met, upper bound < 0.9
  not met, else undecided; fewer than 5 sessions with judged tasks: undecided) and says it is the floor applied to cloud-first as
  used, not the local-first vs cloud-only comparison. σ of ln cost (pooled within arms), the ICC of tasks in sessions (one-way ANOVA,
  clipped to [0, 1]), the cluster size m̃, the design effect 1 + (m̃ − 1)ρ (1 when every session has one task) and the n per arm for a
  25% cost difference and for acceptance falling to 0.9× (α 0.05, power 0.8) are printed.
- **Allocation.** Sessions are blocked by `cloudOnlyShare` when every E0 session of the stratum carries it (read when the router
  writes it, not in 0.3.0), else by `routerVersion`. A permutation χ² test (2000 draws, seed 1) of the block × arm table flags
  unequal allocation (p < 0.05, ≥ 2 blocks of ≥ 10 sessions); then the ratios per block with ≥ 5 sessions per arm are printed.
- **E0b** (E0 v2, router ≥ 0.5.0: the cloud-only reference drawn per task chain; JSON `routerArms.e0v2`, after *E0*). **Unit** =
  (main session, root of the `attemptOf` chain) from its first line carrying `E0b=…`, a `spawn` or a `refuse` line (a review card, a
  `spawn` with `reviewOf`, is never a unit: its cost is the reviewed chain's); its arm is
  that line's level (intention to treat: a later line with the other level keeps the unit in its first arm and is counted,
  `E0b: n units with conflicting draws`). Earlier attempts of the chain are pre-treatment (excluded, counted); a forced line never
  starts a unit; a unit whose first triggered spawn was refused is a unit of its arm, not accepted (a `refuse` line written with
  `sessionId: ""`, the router not knowing the main, takes the main of its chain's next line; with none it is counted,
  `E0b lines without a main session (in no unit)`). **Period**: the chain is read
  from the whole log, and a unit is in the period iff its first E0b line is (a re-spawn of a chain begun before `--since` is no start:
  the router labels a re-spawn only of a cloud-only chain or one triggered again, so cutting the lines would cut the arms unequally);
  outcomes after `--until` are not yet seen. **Outcomes** from the start on:
  cost = every attempt's child subtree and its review children (forced and explicit re-spawns included), verdict, accepted (as for
  tasks; verdict, check, review and escalate lines carry no session, so a line belongs to a task from its spawn to the next spawn of
  the same name, a later main session may reuse it), escalated, revised, refused, a joined merge's revert within 7 days, and main $/unit: each request of the main session split
  equally over the session's tasks open at it, a task being a chain, unit or not (untriggered, forced; a review card is no task
  here), and a unit taking its share; the others' shares are no unit's (a model, secondary). Covariates are the first line's `kind`, `estTokens`, `importance`,
  `ability`, `planned` (never `level`: it follows the arm). **Estimates** per `cloudOnlyShare` block (the share on the unit's main
  `session` line): as-used ÷ cloud-only of mean $/unit, Lin-adjusted on `kind` (kinds below 5 units in an arm pooled into `other`)
  and ln(1 + `estTokens`), plus `importance` and `planned` from 100 units per arm, the unadjusted ratio beside it (a covariate absent
  from an arm, e.g. an `other` kind in one arm only, cannot be adjusted for: the Lin ratios are then the unadjusted ones, with a
  `rank-deficient design` warning; `planned` is left out while it is a function of `kind` in an arm, which a kind's preferred member (router 0.9.0) makes it; the test uses the pooled kind and planned labels of each arm. The deploy date is a split point: read the periods before and after it apart with `--since`/`--until`, not required); $/accepted unit
  as a ratio of sums; the ratio of geometric means (the same model on ln cost, over the units that cost > 0: ln 0 is undefined and any
  floor would decide the ratio, so the units at $0, a refused chain without a retry for one, are counted beside it,
  `geometric mean leaves out units that cost 0`); 95% CIs by a bootstrap over main sessions (2000 draws; a draw with no unit in an arm or a denominator 0 is dropped and
  `bootstrap draws dropped` counts them, as in *E0*), G and m̄ printed, below 20
  sessions also the unit-level CI and a warning. Acceptance, escalation, revision and refusal as risk differences with Newcombe and
  cluster CIs, descriptive below 200 units per arm. **By member** (router 0.9.0; descriptive, as-used arm only): the units' started `workerMember` with their counts, the units that started on another member than `planned` (contention among them), and a 2×2 of draft × started on the kind's `preferred` member over the units whose kind prefers one (reviewed, revised of reviewed, escalated; started on the preferred member is post-treatment, load-selected: descriptive only). **$ measurable**: as in *E0*, a block's $ columns and its four $ ratios are `–`
  unless every unit in it has an exact cost (as-used holds the local requests, so dropping an unconverted local cost would make it
  cheaper by construction); the line `$ not measurable: local cost not in $ (currency.rates)` names the untimed local requests, the
  risk differences stay. **Allocation (SRM)**: per block, the exact binomial test of its cloud-only units
  against the share; p < 0.001 flags it `trigger may differ between arms` and its ratios are not printed. **Availability** per
  week: of the routed `spawn` and `refuse` lines (those carrying `triggered`), the share planned on a local member, its uptime
  (`localUp`) and the trigger rate over those. **Gate**: one line, `E0b gate (≥ 30 units per arm): met | not met (cloud-only n_c,
  as-used n_a)`, refused units counted, over every unit of every share block (the estimates are per block, and a block may hold
  fewer than 30 per arm while the gate reads met); the owner may waive it, the report only reads it. An estimate holds at the share it was
  measured at: at share s only 1 − s of the triggered chains load the local slot. E0 reads `E0` arms only (an E0 v2 session is
  outside it, never a contradiction), and the readers of a task's arms (factor tables, the forced spawns left out) skip `E0b`.
- **Factors.** Per factor, stratum and unit: levels in curve order (numeric levels by value, `unbounded` last), $/unit, $/accepted,
  acceptance, the effect on $/accepted against the first level of the locked `FACTORS` list, and a frontier mark on point estimates.
  A review-unit factor is not tabled here: E3 (router 0.4.0), which Router quality counts by review unit, is listed with a pointer to
  *By arm* (JSON `factors.notAnalysed[].analysedIn`), and so is E0b (unit `chain`) with a pointer to *E0b* below; one that nothing
  analyses yet is listed as not analysed. The factors counted by
  unit are one list in the code, `REVIEW_UNIT_FACTORS` (`core/analyse/review-unit.ts`).
- **Factors of router 0.7.0 and 0.8.0 (PE-5, PE-6): E6, E8, E9, E10, E11, E16 and E17 are units other than a session or a child (a request,
  node, package, ladder entry or review): listed as not analysed yet, but E17, which *Analysis: E17 harm rule (PA-4)* analyses per review unit (listed with that pointer). The analysis notes, fixed before their tables exist: E7 is read on the
  requests with E16 = `local` and E9 off, the only place where it acts (D130, D134); a review line joins its node by `branch` (its node's
  branch: a review line carries no node id, D131); a plan author's `plan-author` review carries the root's branch, and an E16 = `opus`
  request's cost counts those lines, the author writing no `contact`; E17 is analysed as assigned (intention to treat): a qwen review's
  arm is its stratum's draw, whatever reviewer ran (a `local-unavailable` line keeps `E17=qwen`), and a shadow carries its shadowed
  review's arms. E14c, E14m, E14f, E14b and E15 are session-unit factors and E18 a child-unit one: tabled like the others.
  E16 limit: a never-ready `opus` plan author writes no line (router lf18: an unavailable author's own review lines show failure, a
  never-ready author none), so a per-protocol E16 analysis cannot see it; intention to treat by arm is unaffected.
- **E1** (re-prefill of local requests). A local request *follows another session* when the previous local request of its provider
  in end order (`ts`, one llama slot) has another session id. Cells: period (setting `e1SplitAt`) × `routerVersion` × follows,
  with the uncached input median and p90 (nearest rank), the share above 20k with a Wilson interval, the prompt time median and
  the prefix reuse where timings exist. Before/after, not randomized.
- **Overlap** lists the period's sessions (the units of the tables above) that are in both a router factor level and a pi-economics design arm.

### Analysis: router quality (PA-2)

The report's `## Router quality` (JSON `routerQuality`) reads the router's `review` and `merge` lines, and from 0.4.0 its work
tree's (`node`, `split`, `crossing`).

- **Reviews.** One `review` line is one overseer attempt with its own `rv-…` id. A **review run** is an attempt-1 line; a line with
  `attempt` ≥ 2 is a **retry** (on the fallback member, or in local-first on the same member: two after a transient error, so
  `attempt` reaches 3; from 0.8.0 a fall-back to the cloud reviewer of E17 adds steps, so `attempt` reaches 4 and, after qwen's own
  first failure, 5). A **shadow** review (`sample: shadow`, E17's measurement of a qwen review) is no review run of its role: the role rows
  leave it out (E17 is read as assigned, see *Analysis: router arms*). First-attempt approve rate = approve ÷ review runs (Wilson interval); `inconsistent` verdicts
  are counted. A row per role and `binding` (router 0.4.0): `binding`, `advisory` (`binding: false`: its `revise` does not stop
  the merge, so its approve rate is no gate's), `–` (not logged: routers before 0.4.0, legacy local mode). Roles in the router's
  `ROLES` order, then others by name.
  JSON: `routerQuality.reviews[]` has one entry per role and binding, with the table's columns; `routerQuality.reviews[].binding` is `binding`,
  `advisory` or `–`; `routerQuality.reviews[].retries` counts the lines of attempt ≥ 2 (it replaced `fallback`, which counted the same lines under a
  name that was wrong for local-first's same-member retries).
- **Merges.** A branch is an episode: the lines of one `taskId` (the branch) and repository (`repoId`, else `repo`), closed by a
  `merged` line (a reused branch name starts a new one). Only a `merged` line names its repository: a request without one (a refused
  or revised request) joins the branch's newest open episode that no other repository claims. Reported: requests per outcome and reason, branches, merged branches, merged on the first request, requests per merged branch.
  Requests are the period's; a branch with a line in the period is taken whole, its lines before the period included.
- **Reverts within 7 days.** A `merged` line with `base`, `commit`, `target` and `repoId` is looked up by `repoId` in the checkouts
  named by the setting `repos` and `pi-analyse --repo` (read-only git: `rev-list`, `log`, `merge-base`, `diff-tree`, `patch-id`,
  `rev-parse`; a path is accepted only at a repository root, and never printed). It is `reverted` when a commit on the local target
  branch committed within 7 days after the merge says `This reverts commit <sha>` of a commit of `base..commit`, or has the inverse
  patch id of such a commit or of the whole range; `clean` when none and the 7 days are over at the analysis time; `pending` before.
  A merge into a parent node's branch (the router deletes it once the parent has merged up) is checked on its **final target**: the branch the chain of `merged`
  lines (same repository, same session when both name one, not earlier) ends on, searched in the whole log; a chain whose parent's line is missing is `not on target`.
  Only a line with a `node` (a local-first node's merge) is followed (pa34 m5; a legacy merge into a long-lived branch is checked on its logged target).
  **Rebased parents (MQ-2, pa34 M1):** the router rebases a local-first node that is behind its target before it merges, a parent merging up included; the leaves' reviewed commits are then no longer on main, so their merge is `not on target` (not measurable), even though the parent's line is there. The chain does not map the leaf's range by patch id onto the rebased range (a known gap, *Known gaps*).
  Not measurable: no base or repoId, repository not configured, commits unknown, not on the target branch (a reset or force-push
  looks revert-like: printed beside the rate), unknown (git failed or timed out in the checkout before a revert was found: never
  counted clean). Rate = reverted ÷ (reverted + clean), Wilson interval.
  **Changed meaning (this release, pa34 m1):** a leaf merged into its parent's branch is now measured on its final target, so its row is no longer `not on target`; one revert of a leaf's commit marks the leaf's row and each ancestor merge's row reverted (their ranges contain the commit). The revert rate and *By arm* `reverted` therefore count each merge at every level, with correlated nested rows. Under `--until`, the history is read as of the end of that day (as E17 reads it, pa34 m1), so a revert committed later is not seen: the merge is pending.
- **By arm.** A review or merge line is attributed to the arms of its own `arms` (local-first), else to the arms of its session's
  snapshot, E0 included. The session is the line's `sessionId`, the main session's, when the router writes it (from 0.4.0, on
  legacy local mode's lines too: link `logged`); else a labelled **heuristic**: a merge takes its review's link (`reviewId`), a review the one session whose ticket
  spawn of its role and member started inside [`ts` − `durationMs`, `ts`]; two sessions are `ambiguous`, none is `none`. Cells with
  heuristic lines say `(heuristic: n)`; the footer counts lines by source and those that cannot be attributed. A branch counts in an
  arm when its attributable lines agree on the arms (lines without a link say nothing); lines that disagree make it ambiguous, in no
  row. A merge's revert goes to its branch's row. An E17 arm is counted here per review run (a line is a run), not per unit: the unit analysis is *Analysis: E17 harm rule (PA-4)*.
- **E3** (router 0.4.0, drawn per review: a review line's own `arms`) counts review **units**, not lines: one (`sessionId`, `branch`, `commit`), the
  router's unit, whose attempts and retries are one unit (a line without `commit` is its own unit; the key is built in one place,
  `core/analyse/review-unit.ts`), and only reviews of the roles `merge` and `integration` (the reviewers E3's draw picks,
  `E3_ROLES`; from router 0.5.0 an integration review is one) of `class`
  `standard` at `actualTier` `standard`, where E3 picks the reviewer. A unit's first attempt decides its first-attempt approve.
  The count column of an E3 cell holds units (its header reads `review runs (E3: units)`).
  A unit's merge is the `merge` line whose `reviewId` is one of the unit's review ids, else whose `commit` is the unit's (same
  session and branch); the branch episode of that merge (see Merges) counts in the E3 cell: branches, merged on the first request
  and the revert of its merged line. A branch is assigned by its first unit (intention-to-treat): the unit whose first review line is
  earliest, and its level is that unit's first line's level (a unit whose lines disagree counts at it too). A branch whose later units
  drew another level stays in its first unit's cell and is counted in `mixed`; a branch that joins no unit (no review, or a review
  outside E3's filter) is in none. Units come from the whole log, like branches. The footer counts the
  units, the E3 lines outside them, the units whose lines disagree on the level, and the branches joined and those with later units of another level (JSON
  `routerQuality.e3`: `units`, `outside`, `disagree`, `branches`, `mixed`). Every other factor of a review line counts review runs.
  **E3's intervals are not clustered:** they count units and branches as independent, though the units of one node or session
  share a draw's context (a TODO of PE-2: cluster by node and session, as the router's outcome log asks).
- **Work tree** (router 0.4.0, local-first; JSON `routerQuality.workTree`). A node is one (`sessionId`, node id), counted once
  by its last `outcome` in the period and its `kind`; splits by `reason`; size crossings by `stage`, with those of `kind: plan` (a
  split plan above `planLines`) apart; the main sessions with such lines. Values in the order of the router's `ENUMS_V2`, others
  by name after them. Counts only: no rate, no arm.
- **Local-first events** (router 0.5.0, local-first; `### Local-first events`, JSON `routerQuality.lfEvents`). The period's
  lines of the events 0.5.0 added, counted: contacts (`contacts`: `n`, `nodes`, by `kind`, `shape`, `outcome`), ladder steps
  (`ladder`: `n`, `nodes`, by `step`, `reason`, `trip`, `outcome`), local-queue waits (`lqueue`: by `waiter`, `outcome`),
  merge-queue turns (`mqueue`: by `outcome`; `rereview` the turns whose review read a rebased tree), the router's `quota`
  lines (`quota`: by `source`, `kind`; `fallbacks` the fallback decisions by `outcome`), hints (`hints`: by trip and
  `stage`), and the review fields 0.5.0 writes (`reviews`: `rereview` rounds, spot-checks by `sample`, batch reviews and
  the leaves they cover); a node is one (`sessionId`, node id), and `sessions` counts the main sessions with a contact,
  ladder, lqueue, mqueue or quota line. Values in the order of the router's lists, others by name after them. Counts only:
  no rate, no arm, no cost; the wait times are *Analysis: router waits (PA-3)*. A router `quota` line is
  not the meter's quota-wait line: a wait's time is the Budget's *Quota waits* (*Analysis: budget*), from the meter's
  lines only. Without such lines the subsection says
  `no contact, ladder, lqueue, mqueue, quota or hint lines and no review fields of router 0.5.0 in the period (local-first)`.
- **0.5.0's values of older events** (D19). A spot review of an ungated child (`role: spot`, joined to its task by `of`,
  written from 0.5.0) counts as a router check of that task in *Router arms* (its `revise` fails the task). E3 units come
  from `merge` and `integration` reviews only (above). A re-review round (`rereview`: a new commit) is a unit of its own,
  as the router defines it. A batched merge without `reviewId` joins its unit by commit. The merge reasons `conflict` and
  `aborted-queue`, `node.kind: fix` and `split.reason: review` are rows of their own.

### Analysis: router waits (PA-3)

The report's `## Router waits` (JSON `routerWaits`; after Router quality) shows the waits that local-first writes down: the local queue's, the merge queue's,
and the router's quota-wait lines against the meter's. Counts and quantiles only: no rate, no cost of a wait, no effect of waiting on anything. A part without its
lines is absent from the JSON and one empty-state line in the report (`no lqueue lines in the period (local-first)`, `no mqueue lines in the period (local-first)`,
`no quota-wait line in the meter and no router quota line of source quota-wait in the period`). Every table is of the period's lines; durations are `ms`, `s`,
`min` or `h`, quantiles nearest rank.

- **Local queue** (`lqueue`, router 0.5.0: one line per wait for the local model's single stream). Rows per waiter × outcome in the order of the router's
  `ENUMS_V2` (`lqueue.waiter`, `lqueue.outcome`; other values by name, an absent one `?`): waits, total, median, p90 and max of `waitedMs`. A granted wait of
  0 ms is a wait. A second table counts the waits of each waiter by the holder of the stream (`holder`; `holder not logged` where the line has none). The
  sessions line gives the main sessions that waited and their total wait per session (median, max); lines without `sessionId` are counted. A line without a
  `waitedMs` is *untimed*: counted apart, in no time cell.
- **Merge queue** (`mqueue`: one line per queued `request_merge`). Rows per `outcome` (the router's `mqueue.outcome` order): turns, total, median, p90 and max
  of `waitMs`, and the turns whose review was a re-review (`rereview`); untimed lines counted apart.
- **Quota waits: router and meter.** The meter's `quota-wait` lines (`start`, `end`, `skip`: one per session the quota waiter ran in, so a child session
  too) are read unfiltered, since the cost sections' request filter would drop them. Each is matched to at most one router `quota` line of `source: quota-wait`
  (the router logs these only while its local-first features are on): same provider, phase (`kind`), window and, when both give one, `resetAt`; the router
  line's `sessionId` (the main session) is the root of the meter line's session; the times at most 60 s apart. Among several candidates the one whose
  `taskId` names the meter line's session wins (`main` for the root, else the child's name from its spawn line), then the nearest in time, then the earlier.
  Per phase: meter lines, router lines, matched, meter-only (split: sessions whose start profile is local-first, where a router line was due, and other
  sessions, where none is expected) and router-only; and of the matched ends the number whose two `waitedMs` differ and the sum of the differences. Router
  `threshold` and `fallback` lines and `source: headers` are no quota-wait lines. How long a wait took, as the meter measured it, stays in *Analysis: budget*
  (*Quota waits*).

### Analysis: E17 harm rule (PA-4)

The report's `## E17 harm rule` (JSON `e17Harm`, after Router waits) judges E17, the local qwen model as the reviewer of the small and inert-like strata
(router 0.8.0), by the router's pre-registered rule (router spec §2.7). It is **sequential over the whole log up to the analysis time**: `since` changes
nothing, `--until` caps the lines and the git history at the end of its day (a past run is reproducible: a revert committed later is not seen). Its summary
line comes first, so that a STOP or a pause flag cannot hide below the tables; without an E17 review line the section is the one line `E17: no review line carries
an E17 arm (E17 is off or not yet drawn)` and the JSON key is absent. The report **recommends; the switch is the owner's** (`experiments.factors.E17.enabled`).

- **Unit and arm.** A unit is one review of one branch at one commit in one session (as E3's, `core/analyse/review-unit.ts`), whose attempts, retries and
  fall-back steps are several lines. Its arm is the E17 arm of its first line, *as assigned*: a qwen review that fell back to the cloud reviewer stays
  `qwen` and is counted `local-unavailable`. Batched review lines never carry E17 and are counted apart. The router logs no stratum: it is the gate line's
  `binding` (`true`: **small**, Sonnet, binding; `false`: **inert-like**, Haiku, advisory). Router 0.8.1 documents it: the stratum is told by `binding` on the gate's own review lines, and a shadow (`role: spot`, `sample: shadow`, always `binding: false`) takes its stratum from the review its `of` names, not from its own `binding` (a shadow whose `of` names no review line, a failed advisory review, makes an inert-like unit). A unit of unknown stratum (no `binding`) is in no table
  (counted), and a unit of an E17 level outside the router's list is left out (once: its shadows are neither joined nor counted again, n1).
- **Shadow and escape.** A shadow (`role: spot`, `sample: shadow`, E17 arm) joins its unit in this order, within its session: `of` is a review id of the
  unit; the shadow's own branch and commit are the unit's; `of` is `<branch>@<commit>` (a failed advisory review leaves no attempt line: a unit is made
  from the shadow, inert-like); else it is *unjoined* (counted). A unit's shadow verdict is that of its first shadow attempt that gave one (`approve` or
  `revise`; none: *shadow without verdict*). Its gate verdict is that of the review line the shadow's `of` names. **Escape** (owner decision Q1, verdict level;
  the log holds no finding text): the shadow says `revise` where the gate verdict was not `revise` (a failed advisory review flags nothing).
- **Seven days and the look.** A unit's time t0 is its `merged` line (joined by `reviewId`, else by session, branch and commit: a failed advisory review's
  merge has no `reviewId`); with none, its first shadow's (counted: *timed from their shadow*). A unit counts when it is shadow-reviewed and t0 is 7 days
  old at the analysis time (before: not yet). A **look** is the moment at which both arms have 50 counted units, then 75, 100, … (owner decision Q3: a calendar cut:
  every counted unit up to that moment is in it, the faster arm's extra units too; later units leave the look unchanged). At a look,
  P = P(p_qwen − p_cloud > δ) for Beta(1 + escapes, 1 + n − escapes) posteriors, δ = 3 pp (small) or 5 pp (inert-like); **STOP when P > 0.9** at any look. The
  integral is numerical and deterministic (no sampling; verified against closed forms and an independent integral, to n = 10 000 per arm). No α-spending: the
  rule is Bayesian and pre-registered as such; its frequentist error rate is not claimed. The table of each stratum lists the looks with the cloud arm's
  shadow-vs-gate disagreement as a baseline (for the binding stratum it equals the cloud arm's escape rate).
- **Status** (owner decision Q4: a STOP is lasting). `collecting` (no look yet: the counts per arm and the first look at 50), `continue` (looks, none stopped:
  the latest, and the next look with the current counts), `STOP (first at look L …; latest look L' …)`: the first stop is reported with the cloud arm's baseline at
  that look; a later look that does not stop does not undo it, so that a daily and a weekly report agree. JSON `e17Harm.strata[]`: `status`, `looks[]`,
  `stoppedAt`, `firstStop`, `latest`, `next`.
- **Context of a STOP.** Per arm: units, merged, shadowed (share of the merged units that were shadowed), shadows without verdict, counted, escapes with a
  Wilson interval, `local-unavailable` units, `review-unavailable` units (a merge that failed for that reason). The router shadows both arms at the same share
  (REV-11): a difference between the shares (Fisher exact, p < 0.01) is flagged, since the shadowed subsets may then not be comparable.
- **Reverts and the pause.** Every merged E17 unit, shadowed or not (owner decision Q2), per stratum and for both strata together (units of unknown stratum
  are in neither): reverted, clean, pending, not measurable (no repository configured, commits or branch unknown), not merged; Fisher's exact test of the qwen arm's
  reverted of (reverted + clean) against the cloud arm's, two-sided and "qwen has more", on merges 7 days old. Revert detection is *Router quality*'s (read-only
  git, `repos` / `--repo`), as of the analysis time, and on the **final target**: a leaf merged into its parent node's branch is checked on the branch the chain of
  `merged` lines ends on. Any qwen-arm merge (any stratum, the unknown one too) reverted within its 7 days raises **PAUSE FOR OWNER REVIEW** at once, naming
  `<branch>@<sha7>` and the merge date, before its 7 days are over; a cloud-arm revert raises none. Without `repos` the flag cannot be raised, and the summary says
  `reverts not checked (no repository configured)`. With `repos`, a treat-arm merge that is not measurable (a rebased parent, *Router quality*) is no clean bill: the summary reads `no reverted qwen-arm merge among <c> checked (<k> not measurable)`, c being the measured merges (reverted, clean, pending), k the not measurable ones. The 7-day window of the pause is PA-2's: router spec §2.7 states a flag on any reverted qwen-arm unit with no window; reading it as 7 days is an interpretation for the owner to confirm.
- **Left out and counted.** Batched review lines, units of unknown stratum or of another E17 level, shadows joined to no review, units whose lines disagree on E17
  (counted in their first line's arm), duplicate shadows (attempt 1 twice for one `of`), shadows whose `of` and own branch and commit name different units,
  units timed from their shadow. JSON `e17Harm.leftOut`.
- **Gaps.** E17 draws per review round (`<node>:<commit>`) and only a round that let the merge go is shadowed: in the binding stratum an arm that asks for more rounds
  is shadowed on later commits, a selection the rule does not see. Units are taken as independent, though those of one node or session share context. A leaf's merge is
  timed from its own `merge` line: a revert on the final branch more than 7 days later is not counted, whenever the parent merged up; a chain whose parent's `merged`
  line is not in the log stays `not on target`, and so does a leaf whose parent was rebased (MQ-2: its commits are off main; the summary counts them as not measurable). E17's queue wait and cost per arm need a review id on the review child's `lqueue` line, which is not logged. No real E17
  line has been seen yet: the readers follow the router's writer and docs (synthetic lines in `log-contract`).

## Data contract (`pi-analyse --check`)

Required = the **required** column above, per event (the outcome log's: `docs/outcome-log.md` of the router); plus two relational rules the joins
need: a meter line of a session named as a child by a spawn event must carry
`parentSessionId`; a meter, spawn or guard line of a session whose root has an
assignment with `ts` ≤ the line's `ts` must carry `arm`. Lines of v0 are checked too
(legacy gaps show up as findings, not errors in the analysis). Optional fields (the †
ones of the outcome log: `assigned`, `routeBase`, `unresolved`, `cwd`, `reviewOf`, `requested`)
are never required, so lines written before they existed pass; when present their type is
checked (`assigned` `router` or `random`, `unresolved` boolean, `requested` `true`, the rest
non-empty strings), and `spotcheck` is a known event. Outcome log v2 (*Version 2* above): a
`session` line requires `profile`, `mainModel`, `startSet` and `routerVersion`; `arms` and the merge fields
are optional and typed; every enumerated outcome field takes its values from `core/router-lists.json`, a field named in its
`ARRAY_FIELDS_V2` per item of its list. From router 0.4.0 (PE-2) `profile`, `node`, `split` and `crossing` lines require the fields
*Version 2* lists as required; the local-first gate's fields and `sessionId` are optional and typed. From router 0.5.0 (PE-3)
`refuse`, `lqueue`, `mqueue`, `contact`, `ladder` and `quota` lines require the fields *Version 2* lists as required, an
enumerated one by its presence (its values from `ENUMS_V2`), the others typed when present; a `quota` line of kind
`threshold` requires `utilization`, one of kind `fallback` its `outcome`, and an `end` passes without `waitedMs`;
a `refuse` line has no `parentSessionId` and no `workerTier` (a unit without a child); `refuse.sessionId`, `mqueue.branch`,
`contact.model` and `contact.member` may be `""` (the writer's defaults: an unknown main session, a node gone after a
restart, a member without a routed model, a spawn forced onto a model of no member); a spawn's E0 v2 fields and a session's
`cloudOnlyShare` (0 < s ≤ 1) are optional and typed. A quota-wait line
requires the fields *Quota-wait lines* lists per phase, with their values; the request rules skip it. A warming-decision line
requires the fields *Warming decision lines* marks required, with their values (`v` 1, `ping` an integer ≥ 1, the counts
integers ≥ 0); its optional fields are typed when present; the request rules skip it. The repo check
`log-contract` runs every writer's real code path and asserts `--check` passes and
every report section has data.

## Known gaps

- **Rebased parents and patch ids (pa34).** A leaf whose parent was rebased (MQ-2) is `not on target`, not measurable, though its commits were merged: mapping the leaf's range by patch id onto the final line's rebased range would measure it (the git port has `patchId` and `range`); not done.
- **E17 PAUSE window (pa34).** The pause is windowed to 7 days (PA-2's); router spec §2.7 states no window.
- **Report paths (pre-existing, 0.11.0).** The report JSON holds absolute paths in `quality.files[].file` (the log files read). The manifest (`inputs`) does not, and REP-4 keeps repository paths out of the report; the `quality` paths are not redacted.
- **Branch summaries** (`/tree` with a summary) are summary requests outside the agent loop like compactions; pi 1.4 keeps
  their usage on the branch-summary entry, which the meter does not read yet: they are not metered.
- A **resumed** child session of a run of the v1 engine (before 0.3.0) took its arm from the spawn event only,
  so its later meter lines miss `arm` (seen 2026-10-03; `pi-analyse --check` names those lines). Since
  the v2 engine a child runtime derives its root's arm from durable state (the session file's
  `subagents/<root>/` directory, or the actor's agent list for an in-memory child), so a resumed child
  has it.
- Warming decisions are logged from 0.7.0 on, and only where cache-lifecycle runs; before, *Warming by state* says *not
  observable*. A decision line holds cache-lifecycle's answer and pi's, not the one sent: a later extension's handler may
  override both (only a following `warming` line shows a warm).
- A decision's `retention` `1h` is the ttl cache-lifecycle sent, not the one the provider honoured: a provider that takes
  Anthropic-format `cache_control` but ignores a 1 h ttl (pi: `compat.cacheControlFormat: "anthropic"` without
  `supportsLongCacheRetention`, e.g. set in `models.json`) is still counted `1h`, and an idle main of a `mainCacheTtl: 1h`
  setup on it gets `retention-1h-idle` and `retention-1h-streaming` stops while its cache lives 5 minutes (rare; its `warming` lines then stop, its
  next request after the 5 minutes misses).
- A wait for a quota reset shows only where the quota waiter ran: without it (or before it) a wait is seen only as the
  `429` error lines before it and the gap after, and the Budget says *Quota waits: not observable*.
- Quota readings of parallel sessions interleave and are slightly stale; per-root and per-arm
  quota is an attribution of the account's rise (see *Analysis*), approximate.
- Lines before 2026-10-03 have no `v` and partly no `arm`.
- Until 2026-10-27, a warm sent while a turn streamed (pi ≥ 1.4) left a `warming` line
  without usage carrying the TURN's headers and `ts`, and the turn line took the warm's
  headers or none (no `q5h`); the warm's own `cache_warm` usage got no line.
- **Router arms and quality** (`pi-analyse`): E1 assumes one llama slot (`parallel = 1`: end order is processing order); with parallel
  slots "after another session" is approximate until the router logs its queue; "after another model" is the previous local request of the provider running another model (fast and deep share one server: a swap), the cells also carry the request's `provider/model`, so a model switch (qwen3.8 → qwen4-deep) and a router deploy separate without a date (`e1SplitAt` still splits periods). The predecessor is the provider's: two providers on one server are not seen as a swap. E0 is cloud-first only; the local-first vs cloud-only
  comparison is cross-profile, not randomized, and not defined. Intervals count requests, review runs and merges as independent;
  they cluster in sessions. On review and merge lines of routers before 0.4.0 (no `sessionId`), their session is a labelled
  heuristic (or none); until it writes `cloudOnlyShare`, E0 is blocked by `routerVersion` only and the report says so (the share
  stays the owner's commitment, fixed during E0). Only the local target branch is read: pull (update) it before `pi-analyse`; a
  revert that is not on the local branch is not seen, and its merge counts clean. Partial manual undos are not detected as reverts.
- **Local-first, router 0.5.0** (`pi-analyse`): the costs of contacts and ladder steps, and the ladder's effects are not analysed: *Local-first
  events* counts lines (O1–O9); the waits are *Analysis: router waits (PA-3)*. The `lqueue`, `ladder` and `quota` lines and the spot reviews of ungated children
  are seen in synthetic logs only (`log-contract`'s scenarios, the router's tests), none from a real session yet: their
  readers follow the router's docs and writer, not observed data. *Router arms* › *E0b* has read synthetic chains only
  (`log-contract`'s E0 v2 pair, the router's examples); below the gate its estimates and its allocation check are weak.
- **E17 harm rule and router waits** (`pi-analyse`): no real E17, `lqueue`, `mqueue` or router `quota` line has been seen yet, the readers follow the router's
  writer and docs (synthetic fixtures). The rule's gaps (rounds drawn per commit, units taken as independent, a leaf's merge timed from its own line, a missing
  parent line) are listed in *Analysis: E17 harm rule (PA-4)*. The router logs `quota` lines only while its local-first features are on, and a profile switch
  mid-session blurs the local-first split of the meter-only quota-wait lines (the start profile is used).
