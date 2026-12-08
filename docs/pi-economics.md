# pi-economics

Home Manager components for the pi coding agent's token economics, under
`programs.piEconomics`. Import `homeModules.default`: it brings every
component and the shared options below. Comments in the source cite the
design record and milestone plans (`spec §n`, `D…`, `T…`); these are
provenance, kept with the author's system configuration, not required
reading. What the components log and measure, the experiment design and
how to run the reports and the bench: `docs/pi-token-economics.md`.

## Shared options (`modules/common.nix`)

### `agentDir`

pi's agent directory, relative to home; default `.pi/agent`. pi's
`PI_CODING_AGENT_DIR` is not modelled: a host that moves the agent directory
sets this option.

### `extensions` (the registry)

`extensions.<name> = { path; checkPath ? path; input ? null; forChildren; description; }`.

- Each entry is linked as `<agentDir>/pi-economics/extensions/<name>` →
  `path`, outside pi's auto-discovered `<agentDir>/extensions`: pi loads it
  from `settings.json`'s `extensions` (`loadOrder`). Home Manager rejects a
  second link of the same name.
- An assertion requires `checkPath` to exist. For a patched source, point it
  at the unpatched input's entry file (probing a build output would be
  import-from-derivation); its message names `input`.
- `forChildren` selects the extensions actor-subagents children load: their
  link paths `<home>/<agentDir>/pi-economics/extensions/<name>`, in load
  order (`loadOrder`), are the internal option `childExtensions`, which
  pi-setup's economics bridge hands to its `programs.pi.actorSubagents` for
  `actor-subagents/settings.json`.
- An entry named `actor-subagents` (pi-setup's patched actor, forwarded by
  the bridge) is how the components learn the actor is there: without it
  `cacheLifecycle` and `experiments` warn.

### `loadOrder` (read-only)

The registry's links relative to the agent directory, in load order:
`experiments`, `token-meter`, `infinite-context`, `cache-lifecycle`, then
the other entries by name (cache-lifecycle masks the request after
infinite-context folded it: the fold overlay refuses a request whose
messages an earlier `context` handler changed; since 0.3.3 the masks are a
`context_with_system` handler, which pi runs after every `context` handler,
so the package route, which loads infinite-context last, masks after the
folds too). While the registry is not empty, `piSettings`
puts them at the front of `settings.json`'s `extensions` (contributor
`loadOrder`, op `ensurePrefix`, order 2000). While `piSettings.enable` is
`false`, nothing lists them and a warning says so.

### `piSettings`

Edits of pi's mutable `settings.json`, run by one activation entry,
`piSettingsMigrate`.

- `enable` (default `true`): while `false`, no entry is rendered.
- `file` (default `<agentDir>/settings.json`): absolute, or relative to home.
- `after`: entries to run after, besides `writeBoundary`.
- `ops.<contributor>`: a list of `{ op; path; value; order ? 1000; }`. Each
  component writes under its own name; a host uses a key of its own.
  `path` is a list of object keys, never a dotted string, never empty.

| `op` | Effect | Missing parents | Other shape on the path |
|---|---|---|---|
| `set` | the leaf becomes `value` | created | op skipped |
| `ensureContains` | appends `value` unless an equal element exists | created, then `[]` | op skipped |
| `removeWhere` | removes the elements equal to `value` | op skipped | op skipped |
| `ensurePrefix` | the list `value` (one value if not a list) leads, in its order; equal elements elsewhere are removed, the others keep their order | created, then `[]` | op skipped |

- `null` on the way or at the leaf counts as missing, except for
  `removeWhere`, which skips the op. `false` at the leaf of `ensureContains`
  and `ensurePrefix` counts as missing too.
- `false` on the way aborts the whole program: the file stays untouched.
- Order: by `order`, then contributor key, then position in the list.
- The entry runs only when `enable` is `true` and at least one op exists. It
  creates an absent file as `{}` (and its directory; its mode from the umask,
  as pi writes it) before the ops, since nothing else loads the registry; a
  dangling link stays as it is, with a notice. A link to a file: the target
  is edited in its own directory, the link stays. What it cannot create or
  write, and an op skipped for another type there or on the way (but
  `removeWhere` with nothing to remove), it names in a notice. It never fails
  the activation, and rewrites an existing file only when its JSON changes.

## Removed and moved options

Three options of the components that existed before 0.3.0 are hidden stubs (`modules/removed.nix`): they
are no options in the generated manual, have no effect, and a definition fails the assertion that says
where the component went (a definition under `lib.mkIf false` is none, so a guarded leftover evaluates).

| Option | Where it went |
|---|---|
| `retry` | nowhere: pi's native retry (`retry.*` in its settings) handles transient errors; the component served an OpenRouter free tier that is gone |
| `taskRouter` | the [pi-task-router](https://github.com/GRBurst/pi-task-router) flake, `programs.piTaskRouter` |
| `actorSubagents` | pi-setup, `programs.pi.actorSubagents` |

Two options of `infiniteContext` changed names in 0.3.2, when its reminders patch was dropped and the options took
upstream's settings names; they are hidden stubs in `modules/infinite-context.nix` of the same kind, enabled or not:

| Option | Where it went |
|---|---|
| `infiniteContext.reminders.default` (removed) | `reminders.nudgeAtTokens` and `reminders.nudgeAtPercent`, the file's top level |
| `infiniteContext.reminders.overrides` (renamed) | `reminders.modelOverrides`, keyed by exact `provider/modelId` only: upstream has no provider-wide rules |

Each option's section below quotes the assertion's message and says what still refers to it here. The registry names `task-router` and
`actor-subagents` stay: they are how the components learn that those extensions are loaded.

## Components

### `bench` (`modules/bench.nix`)

pi-bench (`packages/bench`, its own `README.md`): `pi-bench` and
`bench-report` on `PATH`, configured through session variables. Every option
at its empty default exports nothing, and the bench keeps its own default.

| Option | Default | Exported as |
|---|---|---|
| `enable` | `false` | — |
| `package` | the flake's `packages/bench` | `home.packages` |
| `dataDir` | `<home>/<agentDir>/bench` | `PI_BENCH_DATA` |
| (agent source) | `<home>/<agentDir>`, not an option | `PI_BENCH_AGENT_SRC` |
| `workDir` | `null` (the bench: `$XDG_RUNTIME_DIR/pi/tmp/bench`) | `PI_BENCH_WORK` |
| `extensions` | the extensions the bench loads by name, one `mkDefault` each: the flake's `infinite-context`, `token-meter`, and `actor-subagents`, `task-router`, `experiments` at their `extensions.<name>.path` while the registry has them (see below) | `PI_BENCH_EXT_DIR`, a `linkFarm` of name → path |
| `baseExtensions` | `[]` | `PI_BENCH_BASE_EXTENSIONS`, the names comma-separated: every run loads them (see below) |
| `orchExtensions` | `[]` | `PI_BENCH_ORCH_EXTENSIONS`, the names comma-separated: the orchestrator factor arms and their children load them (see below) |
| `router` | `{}` (the bench: the run-time base alone, see below) | `PI_BENCH_ROUTER`, a JSON file merged over the run-time base; an orch arm merges its `routing`, `delegation`, `t0Limits` over both as `lib.recursiveUpdate` does |
| `agentsBaseline` | `null` (the bench: `<agent source>/notes/…`) | `PI_BENCH_AGENTS_OFF` |

The bench's `extensions` default covers the flake's own packages and the
registry's `actor-subagents`, `task-router` and `experiments` (whoever installs them). A
definition adds names (extensions of your own, not shipped here) or replaces one
by name; `lib.mkForce {}` exports nothing, and the bench then looks the names
up in the registry's links, `<agentDir>/pi-economics/extensions`.
`cache-lifecycle` is not loaded by the bench arms and is not in the default. `experiments` is loaded only by an
arm with a `pi.<lever>` factor (a process-scope lever such as `pi.compaction.reserveTokens`; such an arm also loads no
`infinite-context`, which cancels native compaction): the bench fails that arm before the run when the link is missing.
The bench writes the run's assignment as `experiments/assignment.json` (`packages/token-meter/LOGS.md`, "Bench assignment").

The orchestrator factor arms start their router settings from a base the bench
reads at run time from `<agent source>/task-router/settings.json`, the router's
live settings, whoever writes them: its keys that name the models and where to
reach them (`models`, `queueMaxSec`, `contextFit`, `localHealthUrl`,
`cloudDailyCap`, `contextWindow`), with `randomize.enabled` and
`spotCheck.enabled` set to `false`; without that file the base is `{}`.
`router` is merged over that base as `lib.recursiveUpdate` does: a definition
of one leaf (`bench.router.models.<m>.model`) replaces that leaf only.

The arms, the orchestrator's and its children's lists and the judges name
only the flake's extensions. Two lists name those of your own. Every run
loads `baseExtensions`: every arm, the factor arms' children, every
judge. The children of the smoke arm `orch` run with the live
agent directory's settings instead, and are not given the list. Your provider login extension, if your pi needs one, belongs here.
The bench does not check for one: an arm without it runs as your pi does
without it. The orchestrator factor arms (`orch-<signs>`, any arm with
factors) and their children also load `orchExtensions`; the print arms, the
smoke arm `orch` and the judges never do. A search tool that only the
orchestrator's setup has belongs there. The order of a run is the base
names, then the arm's (or the children's) own list, then the orchestrator's
extras, each name once. Each name must be defined in `extensions` (an
assertion, `pi-economics: …bench.baseExtensions names …`, and the same for
`orchExtensions`), unless `extensions` is empty. An old arm of
`<data>/arms.json` that names one of your extensions still runs, and its
runs still report and judge, as long as `extensions` defines the name.

### `actorSubagents` (moved)

The patched pi-actor-subagents (its three patches, the package
`pi-actor-subagents-patched` with `passthru.spawnPolicyApi = 2`, its suite and
its settings file `<agentDir>/actor-subagents/settings.json`) is pi-setup's
`programs.pi.actorSubagents` (router-extraction design §7.2). Here
`programs.piEconomics.actorSubagents` is a hidden stub (`modules/removed.nix`):
any definition fails the assertion

    pi-economics: programs.piEconomics.actorSubagents moved to pi-setup (programs.pi.actorSubagents)

and has no other effect; a definition under `lib.mkIf false` is none.

What still refers to the actor here: the registry entry `actor-subagents`
(above), which the components read for its presence and the bench links;
`childExtensions`, the list pi-setup's bridge hands back for the actor's
settings file; the copies of `__subagentsApi_v1` in cache-lifecycle,
experiments, the bench probe and the runtime guard, compared with pi-setup's
provider (`iface-subagents-*`); and the checks that load pi-setup's actor
(`pi-install-actor`, `home-files`, `nix-route-smoke`).

### `tokenMeter` (`modules/token-meter.nix`)

The token meter (`packages/token-meter`): one JSON line per provider request
(tokens, cost, quota headers, retries; no prompt or response text) in
`<agentDir>/meter/YYYY-MM.jsonl`, in main sessions and children, and the
reports over every log pi writes about itself.

| Option | Default | Effect |
|---|---|---|
| `enable` | `false` | registry entry `token-meter` (`forChildren = true`); `meter-report` and `pi-analyse` on `PATH`; `<agentDir>/LOGS.md`, the manual of every log `pi-analyse` reads |
| `package` | the flake's `packages/token-meter` | the extension; `passthru.report` and `passthru.analyse` are the two commands |
| `settings` | `{}` | written to `<agentDir>/token-meter/settings.json` when non-empty (`enabled`, `dir`, `rawRatelimit`; each has a default in the package) |
| `plans` | `{}` | per provider name: `billing` (`subscription`, `api`, `free`, `local`; a provider without a plan is `api`), `windows` (`5h`, `7d`), `rate` (`amount`, `currency`, `per = "hour"`; only with `billing = "local"`, else an assertion names every such provider: `pi-economics: tokenMeter.plans: a rate is set but billing is not "local" for <names>`); written to the key `plans` of the same file when non-empty (an unset `rate` is left out); the meter writes `billing` on every line (LOGS.md, *Meter line v2*) |
| `analyse.schedule` | `enable = false` | a systemd user timer runs `pi-analyse --until yesterday` at `onCalendar` (default `"Mon 06:00 UTC"`) and writes to `<agentDir>/reports`; `repos` (absolute paths, each a `--repo`) and `extraArgs` (only `--since YYYY-MM-DD` and `--repo /absolute/path`); Linux only; the paragraph below |
| `currencyRates` | `{}` | conversion rates, written to `currency.rates` of `token-meter/settings.json`: the key `"FROM/TO"` (three capitals each; 1 FROM = rate TO), a positive number; the inverse is used when only `"TO/FROM"` is set (both set: the direct one; a pair that disagrees by more than 1 % warns once on stderr). A key of any other shape is an assertion naming it: `pi-economics: tokenMeter.currencyRates key <k> is not "XXX/YYY"`. The Budget's costs by currency (API-eq cash $ in USD, each local rate's currency) are totalled only with one currency or a conversion; the experiment table converts its secondary-currency column the same way |

`pi-analyse` also reads two keys of `settings`: `repos` (absolute paths of git checkouts, default `[]`; a relative entry is dropped
with a warning) and `e1SplitAt` (an ISO date, UTC midnight, or an ISO time with `Z` or an offset, that splits the E1 re-prefill table into
before and after; default `""`; any other value is one period, with a warning). `pi-analyse` with `--repo` (an absolute path, repeatable) adds a checkout. The `## Router quality` section finds each merge's
repository by its `repoId` among these checkouts, reading them with read-only git commands; `git` is a runtime input of the
`pi-analyse` command, and a path that is no repository root is reported by its index in `repos` (`repos[<i>]`, counted in the settings file) or its `--repo` number (`--repo #<j>`), never by its path. LOGS.md
(*Analysis: router arms (PA-1)*, *Analysis: router quality (PA-2)*) defines both sections.

`pi-analyse` also has a schedule (`tokenMeter.analyse.schedule`, off by default; sched D1: the command is the meter's, so its options sit
under `tokenMeter`). With `enable = true` a systemd user timer runs `pi-analyse --until yesterday` (every time-dependent judgement as of the
end of the previous UTC day) at `onCalendar` (default `"Mon 06:00 UTC"`: the zone is part of the default, since the day is a UTC day; a
time without a zone is local time) and writes the report to `<agentDir>/reports`. `repos` adds `--repo` for each absolute path; `extraArgs`
is an allowlist of the pairs `--since YYYY-MM-DD` and `--repo /absolute/path` (anything else, `--apply` included, fails the switch: pi-analyse's
writing flag stays manual). The schedule needs the tokenMeter and the systemd user units, so it is Linux only: on another platform enabling it
fails with `pi-economics: tokenMeter.analyse.schedule needs systemd user units (systemd.user.enable, Linux); run pi-analyse by hand elsewhere`.
A user timer runs only while the user manager runs (you are logged in, or `loginctl enable-linger`); `Persistent` runs a missed run at the
manager's next start. Paths are escaped for systemd (`%` and `$` doubled; a backslash or a newline in `repos` or `extraArgs` fails the switch).
Every report carries its input manifest (`## Inputs`, JSON `inputs`).

The notice: in an interactive pi session (the terminal, or an RPC front-end such as pi-web; not children, `pi -p`, or JSON mode) a new
session start shows one warning line when the newest report in `<agentDir>/reports` (manual runs included) holds an E17 STOP or PAUSE FOR OWNER REVIEW that has not been
shown before. The messages of the schedule's assertions (each fails the switch) are, with the values in angle brackets:
`pi-economics: tokenMeter.analyse.schedule.enable needs tokenMeter.enable`;
`pi-economics: tokenMeter.analyse.schedule needs systemd user units (systemd.user.enable, Linux); run pi-analyse by hand elsewhere`;
`pi-economics: tokenMeter.analyse.schedule.repos entry <r> is not an absolute path`;
`pi-economics: tokenMeter.analyse.schedule.extraArgs: <a> is not allowed (allowed: --since YYYY-MM-DD, --repo /absolute/path; the schedule sets --agent-dir, --out and --until)`;
`pi-economics: tokenMeter.analyse.schedule: <v> holds a backslash or newline (systemd would unescape it)`. It names the new findings and the report's `.md`. It sends no request, uses no tokens and changes no setting; it shows even with
metering off (it depends only on the reports). Its only write is `<agentDir>/reports/.notice-seen.json`, the findings it has shown
(`{"v":1,"findings":[…]}`); delete that file to see the line again.

Without the actor (`extensions.actor-subagents`) there are no children to
meter and no `parentSessionId`; without `experiments` the lines carry no arm; without
the task router (pi-task-router) and `experiments` the reports lack their tier
and arm sections.
None of these warns.

### `analysisSkill` (`modules/analysis-skill.nix`)

The agent skill `pi-token-economics-analysis`
(`skills/pi-token-economics-analysis`): it runs `pi-analyse`, reads
`LOGS.md` and proposes decisions. It writes no file.

| Option | Default | Effect |
|---|---|---|
| `enable` | `false` | requires `tokenMeter` (an assertion) |
| `package` | the skill directory, `SKILL.md` at its root | every `~/.pi/agent` in the text replaced by `~/<agentDir>`; with the default `agentDir` the text is the source |
| `path` (read-only) | `null` while disabled | the directory to link as `<skills dir>/pi-token-economics-analysis` (the frontmatter `name`) |

### `cacheLifecycle` (`modules/cache-lifecycle.nix`)

The prompt-cache lifecycle (`packages/cache-lifecycle`): on the first request
after the prompt cache expired it elides stale tool results and thinking
outside a protected tail; it can request a 1 h cache TTL for the main
session and, separately, for its children; and it decides pi's idle cache warming (orchestrator-aware: a main
with running children, and a child awaiting a reply, stay warm). Main
sessions and children load it.

Its warming rule, the first that holds: while the quota waiter waits on the
session's provider, pi decides; a session whose requests carry the 1 h
lifetime on the provider it uses now stops, idle or streaming (since 0.14.0;
idle: as pi's own 1 h schedule would, its first ping after 54 min being past
pi's 30-minute idle limit; streaming: the 1 h write covers any wait under 60
minutes), under both `warmPolicy` levels, for every role and state, with the
reason `retention-1h-idle` or `retention-1h-streaming`; `native` leaves the
rest to pi; without the actor pi decides; a finished child stops; a main with
running children and a child awaiting a reply, both with the 5 min lifetime,
stay warm; else pi decides. The price: a streaming wait of 60 to about 118
minutes now misses once (a 1 h rewrite), where the pings would have kept the
cache. There is no warming cap of its
own: pi's limits bind first. Every decision is published on the session's bus
`pi-economics:warming-decision:v1` (role, state, phase, retention, prompt
size, ping number, pi's answer and its own, the reason), and token-meter
writes it as a `warming-decision` line (`packages/token-meter/LOGS.md`).
A hooked child's summary response (its compaction or branch summary runs through the provider hooks) counts as the session's
last request, as any 2xx response does; negligible for local placements, which have no TTL cache.

| Option | Default | Effect |
|---|---|---|
| `enable` | `false` | registry entry `cache-lifecycle` (`forChildren = true`); the piSettings op `ops.cacheLifecycle`: `set ["cacheWarming"] "idle"`, order 1500 |
| `package` | the flake's `packages/cache-lifecycle` | the extension |
| `settings` | `{}` | written to `<agentDir>/cache-lifecycle/settings.json` when non-empty (`warmPolicy`, `mainCacheTtl`, `childCacheTtl`, `maskOnCold`, `protectedTailTokens`, `identityShim`; each has a default in the package) |

`childCacheTtl = "1h"` (default `"5m"`) gives every child session the 1 h cache lifetime, as `mainCacheTtl` does for
the main; a 1 h session gets no warming ping, idle or streaming (a long tool call; before 0.14.0 a streaming one still did).
Subscription billing only: on API-key billing a 1 h write costs 2x the input price, 1.6x a 5 min write; on Max a 1 h
write measured about the same quota as a 5 min write (2026-12-08). `"5m"` leaves pi's request as it is, so
`PI_CACHE_RETENTION=long` still yields 1 h. It is a setting, not an experiment lever: with it on, the children of both
arms of a `mainCacheTtl` experiment run 1 h, and the contrast covers the main only.

`maskOnCold` judges a session cold by the TTL its setting asks for (`mainCacheTtl` for a main, `childCacheTtl` for a child),
not by what was sent. So a child on a provider that takes no 1 h request (a non-Anthropic model) is judged cold only after
60 min under `childCacheTtl = "1h"`, though its cache may be shorter; and with `"5m"` plus `PI_CACHE_RETENTION=long` a session
is judged cold after 5 min against a live 1 h cache, so masking rewrites it. Masking is off by default.

pi asks for a warming decision only while its `settings.json` says
`cacheWarming` is `"idle"`, and pi's default is `streaming`. The op edits
that file (the entry creates it if absent); pi keeps its default while
`piSettings.enable` is `false`. Without
the actor in the registry (`extensions.actor-subagents`) it warns: no
warming while a session waits on its children.
Without `infiniteContext` the `context_peek` guard has nothing to log; without
`experiments` its own settings decide every factor. Neither warns.

### `experiments` (`modules/experiments.nix`)

The online experiment (`packages/experiments`): one arm per main session, drawn from the design of
its stratum (the setup its model belongs to: billing class or model globs, each with its own factors and
objective), recorded in `<agentDir>/experiments/assignments.jsonl` and
served with its levers' states on each runtime's internal channel
`pi-economics:levers:v1` (`pi.events`; the former global `__piExperimentsApi_v1` is removed).
A lever starts once its target extension asked the channel in that runtime; its
add-on (`packages/experiments/addons/`) reads it back. A child runtime never draws:
it derives its root's assignment and serves it on the child's own channel. The default cloud strata's
factors (`warmPolicy`, `mainCacheTtl`, `maskOnCold`, the full 2³: 8 arms, the former design v4) are
`cacheLifecycle`'s; `tokenMeter` records the arm ids and every lever's state; the task router's levers
are no factors any more: it randomizes them itself and the analysis reads them as extension-owned. The
strata, objectives, eligibility and the read-back states are explained in `docs/pi-token-economics.md`.
A factor's `lever` is an add-on's id (`cache-lifecycle.*`) or a data-only kind that sets pi
itself, in the control tier (read back at `before_agent_start`; main sessions only: a child's levers line omits them, as it
omits `cache-lifecycle.mainCacheTtl`): `pi.thinkingLevel` (levels from
`off`, `minimal`, `low`, `medium`, `high`, `xhigh`; read back is the session's effective level) and
`pi.activeTool(<name>)` (levels `false` and `true`: the tool in or out of the active set; a tool pi does not
register is refused up front). A resumed or reloaded session keeps the level pi restored: the engine only reads it
back there (`refused` when it is not the assigned level). The module refuses levels pi does not accept
(`pi-economics: experiments factor <f> in stratum <s> has a level that <lever> does not accept`); the first level is the
baseline, so `[false, true]` for a tool that is off by default.
A third kind seeds any extension that adopts a value recorded on the session branch the way infinite-context does,
without the repository naming it: `session-entry(<customType>,<field>)` (seed tier). The engine appends the custom entry
`{ <field>: <level> }` at its own session start, before the target reads the branch (it does not append again when the
latest record already holds the level, a reload), and reads back the latest entry of that type at `before_agent_start`: the
target's own record (source `ext`, `refused`) when it drew another value. A record whose field holds no level a levers line can carry (an object, `null`, a string
that is no level name) is another value, recorded as `invalid`. The seed is no evidence of anything, so the factor
names its `target` (`{ name, lever, levels, target }`: a name pi lists as a tool or a command, e.g. the extension's
command): `confirmed` needs the target listed at read-back and the latest record to hold the level, else the state stays
`unverified` (no target, target not listed, or a record of the type that predates the seed and differs: a target that
loads before pi-economics drew its own value, until a later entry shows the target's). A listed target that ignores the
seed without recording anything still reads `confirmed`: the read-back sees what the target records, never that it
adopted. Children are seeded with their root's level. The module refuses a session-entry factor without a target
(`pi-economics: experiments factor <f> in stratum <s> has a session-entry lever without a target`), a factor whose
`lever` is neither an id nor an id of a kind (name and number of arguments) of `packages/experiments/addons/catalogue.json`,
which `test/catalogue.test.ts` holds equal to what the engine registers (`… has an unknown lever <lever>`: it would
randomize nothing) and a level that is not a level name (`a-z`, `0-9`, `_`, `-`, at most 32
characters), a number or a boolean (`… has a level that is not a level name, a number or a boolean`); the package's
`parseStrata` drops such a stratum with a warning.
Corrections and `/rate` ratings go to `<agentDir>/guards/events.jsonl`. There
is no timer for it: `meter-report --arms --posterior` updates the posterior on demand, and the scheduled report
(`tokenMeter.analyse.schedule`) never passes `--apply`.

A stratum can put `infiniteContext`'s fold-reminder limit under test (the add-on
`addons/infinite-context.ts`, tier `seed`, lever `infinite-context.nudgeAtTokens`); the default `local` stratum does so with exactly this factor (levels 0.25 and 0.75, objective `localCost`):

```json
{ "strata": { "local": { "match": { "billing": ["local"] }, "objective": "localCost",
  "factors": [{ "name": "nudge", "lever": "infinite-context.nudgeAtTokens", "levels": [0.25, 0.75] }] } } }
```

A level is a fraction `q` of the range that the session's model resolves to
(`infiniteContext.reminders`: its exact `modelOverrides` key, else the top level): the
limit is `round(min + q·(max − min))` tokens. At `session_start`, before
infinite-context's own handler, and again at `model_select`, the engine appends
infinite-context's settings record (`{ nudgeAtTokens, nudgeAtTokensRange }`) unless the
branch's latest record already holds that value and range (a resumed session, a switch
within one range), so that the extension keeps it; the record on the branch after the
extension's handlers is the read-back (`confirmed`; an extension that redrew it: `refused`, source `ext`, the
value it drew). The extension completes its record with `nudgeAtPercent`, the seed has
none: while the latest record lacks it the extension has not adopted anything, and the
state stays `unverified` (a tool of that name from another extension, a misordered load). A fixed number draws nothing and ignores records. The lever gates the draw (P12): a main whose model resolves at `session_start` to no range, or while infinite-context is not loaded, is ineligible, not refused (the gate is all-or-nothing per session: every gating lever of the stratum's design must be loaded and settable, and one failing makes the session ineligible whatever its other factors, as a partial design would break the factorial): its `assignments.jsonl` row has `eligible: false`, a `reason`, no arm, no seed, and no block is consumed (the analyser's refusal rate never sees it). A drawn session that later switches to a model with a fixed number is refused up front (`refused`, source `fixed`, `a` = the level, as there are no
tokens to assign; the state shows once the extension's record is read back, at the first prompt). The owner's ranges (a range at the top level, or per model in `infiniteContext.reminders.modelOverrides`) decide which models are eligible. The engine reads the settings from the
extension's settings file once per runtime, as the extension does: a file rewritten
mid-session is the next session's. The lever is live when pi lists infinite-context's `context_fold`
tool (the extension never asks the channel); a child seeds its own branch with its
root's level in its own model's range. The check `ic-seed-contract` runs the real
extension against the add-on.

| Option | Default | Effect |
|---|---|---|
| `enable` | `false` | registry entry `experiments` (`forChildren = true`: in a child it draws nothing and serves its root's arm and levers) |
| `package` | the flake's `packages/experiments` | the extension |
| `settings` | `{}` | written to `<agentDir>/experiments/settings.json` as given, `{}` as `{"mode": "explore"}` (`mode`, `minExplore`, `strata` (default: one per billing class of `tokenMeter.plans`, and `api`; cloud classes get the cache-lifecycle factors, `local` the infinite-context nudge; `{}` opts out: no stratum, nobody is drawn), `guards`, `correctionRegex`; the v1 engine's `factors`, `maxArms`, `baseline` are not applied and draw a warning; `baseline` still labels the analyses of v1–v4 designs); the file is the extension's opt-in: without it experiments is inert |

Without the actor in the registry (`extensions.actor-subagents`) it warns:
in-memory children are not recognised (it reads the actor's agent list; children
with a session file still run their root's arm).

### `infiniteContext` (`modules/infinite-context.nix`)

pi-infinite-context (upstream input `pi-infinite-context`), built unpatched
since 0.3.2 (up to 0.3.1 a local patch added provider-wide rules; upstream
now reads limits per model itself). The input must be upstream 9c08a04 or
later, the revision that brought `modelOverrides` and the re-resolution at
`model_select` (the locked one is 9ece149): an assertion fails when
`<src>/extensions/infinite-context/settings.ts` does not mention
`modelOverrides`, as an older extension would drop the overrides silently. It folds ranges of the agent's own
conversation by message id and reads the folded originals back on demand
(`context_peek`, `context_search`; there is no unfold), and reminds the agent
to fold. Main sessions and children load it (`forChildren = true`).

| Option | Default | Effect |
|---|---|---|
| `enable` | `false` | registry entry `infinite-context` (link `<agentDir>/pi-economics/extensions/infinite-context` → the package's `extensions/infinite-context`) and the settings file |
| `package` | the flake's `packages/infinite-context` | a copy of the unpatched source |
| `reminders.nudgeAtTokens`, `reminders.nudgeAtPercent` | `null` | the file's top level, for every model without an override (each `null` = the extension's 150000 tokens / 75 %): `nudgeAtTokens` a positive integer or a range `[min, max]` with min < max, `nudgeAtPercent` a share of the model window in (0, 100] |
| `reminders.modelOverrides` | `{}` | the same two fields per exact `provider/modelId` (pi's `compaction.modelOverrides` convention; a key without a provider and a model id fails an assertion, as it would match no model). Each field resolves on its own: the model's override, then the top level, then the extension's default. Nulls and empty overrides are left out of the file |
| `settings` | `{}` | merged into the file with `lib.recursiveUpdate`, on the right of what `reminders` renders (`nudgeAtTokens`, `nudgeAtPercent`, `modelOverrides`) |
| `src` (internal) | set by `homeModules.default` from the input | the unpatched source the existence assertion probes |

The file `<agentDir>/infinite-context/settings.json` is always written, as
literal text; with every option at its default it is `{}`. The extension's
parser is fail-open: it ignores an unknown key and drops an invalid value, so
the module asserts what its types let through (a range whose min is not below
its max, a share of 0, a key that is no exact model) and the `home-files`
check reads the rendered file back through the package's own parser, the top
level and each override for its model. A range assigns each branch one limit,
recorded as `infinite-context:settings` (`nudgeAtTokens`, `nudgeAtPercent`,
`nudgeAtTokensRange`; no field names the override): the branch keeps the latest
record of the same range whose value lies in it, so a model switch to a model
with the same limits (range and `nudgeAtPercent`) records nothing (one with
another `nudgeAtPercent` records the kept draw with it), and a switch back to an earlier range takes
that range's earlier draw again; a range without such a record draws. A
`model_select` re-resolves the limits once the extension has loaded (pi
1.4 emits it for every change of a session's model). A record that an earlier
handler appended is kept when it fits (that is how `experiments` seeds the
limit of an experiment's arm, without the extension knowing it; the check
`ic-seed-contract` holds that contract). The extension reads the file once
per load: a changed file (a Home Manager switch) applies to sessions and
subagents started afterwards, or after `/reload`.

Soft dependency, which does not warn: `cacheLifecycle`'s `context_peek` guard
reads infinite-context's tools.

### `retry` (removed)

The former `retry` component, a patched retry extension for OpenRouter's
daily free-tier cap, is gone with that free tier (redesign D19): pi's native
retry (its `retry.*` settings) handles transient errors.
`programs.piEconomics.retry` is a hidden stub (`modules/removed.nix`): any
definition fails the assertion

    pi-economics: programs.piEconomics.retry was removed; pi's native retry (settings retry.*) handles transient errors

and has no other effect; a definition under `lib.mkIf false` is none. The
keys the component once wrote into pi's mutable `settings.json` (its child
rule, the `settings` leaves) stay there; pi ignores them, remove them by hand.

### `taskRouter` (moved)

The task router is a flake of its own,
[pi-task-router](https://github.com/GRBurst/pi-task-router): its module
`programs.piTaskRouter`, its package, local mode, the golden grid, its checks
and its design record and research live there (router-extraction design §7.3).
Here `programs.piEconomics.taskRouter` is a hidden stub (`modules/removed.nix`):
any definition fails the assertion

    pi-economics: programs.piEconomics.taskRouter moved to the pi-task-router flake (programs.piTaskRouter)

and has no other effect; a definition under `lib.mkIf false` is none, so a
guarded leftover still evaluates.

What still refers to the router here, by its registry name `task-router` or its
input: the bench's `extensions` default and run-time base (above); the reports'
tier sections, which read its outcome log; its experiment factor; the checks
`log-contract` and `nix-route-smoke`, which read
the `pi-task-router` input; the lists it exports, which `nix run .#render` writes
from that input into `packages/token-meter/core/router-lists.json` for the meter's
contract; and the claim channel its runtime guard shares with
the three copies here (`runtime-guard-copies`).

## Quota waits

Waiting out a quota window (a session that pauses until the 5-hour window reopens and then resumes) is not
pi-economics' job (`docs/scope.md`): the quota waiter is an extension of its own, in its own repository
(pi-quota-wait), provided through pi-setup. pi-economics observes it and never drives it:

- token-meter writes each event of the waiter's session bus `quota-wait:v1` as a `kind: "quota-wait"` line
  (`packages/token-meter/LOGS.md`, *Quota-wait lines*); every request reader skips these lines.
- `pi-analyse` shows the waits in the Budget (*Quota waits*: wall and session time per provider, window and
  reset, resumed, cancelled and interrupted waits, skips); without such lines it says "not observable".
- cache-lifecycle leaves the warming decision to pi in every session of a provider the waiter's registry
  (`globalThis.__quotaWait_v1`) lists a wait for: a warming ping would only meet the exhausted quota.
- The bench turns the waiter off in its runs (`quota-wait/settings.json` in each factor arm's agent dir).

No option here refers to the waiter. The checks read its events and registry type from the `pi-quota-wait`
input (check-only, like `pi-task-router`).

## The pi package

The repository root is a pi package (`package.json`, rendered; spec decision D1): the three own extensions
(`packages/{cache-lifecycle,experiments,token-meter}/index.ts`), the analysis skill (`./skills`) and
the two CLIs (`bin`). A user without Nix installs it with `pi install git:github.com/GRBurst/pi-economics@v<version>`
(`README.md`, "Without Nix"); the Home Manager route is unchanged but for the deltas below.

**Render rule.** Only `nix run .#render` writes `package.json`. `render/default.nix` evaluates the module for one
fixture (every component on but `bench`), maps the registry's own names to `./packages/<n>/index.ts` (a name without a
package directory is a render error; the upstream `infinite-context` is skipped, the user
installs it; the actor, pi-setup's, is never in the fixture's registry) and adds `bin` when `tokenMeter` is on. It also writes
`packages/token-meter/core/router-lists.json`, the router's exported lists (outcome log v2) as data for the meter's contract,
which ships without the router. `render-package` compares the committed files with it;
`pi-package-manifest` states the manifest's laws one by one (private, keyword, semver, peers = pi's five host
packages, imported-is-peer, no dependencies, paths, bin shebang and mode, skill fallback paths). The version is the
constant in `render/default.nix`; the tag is `v` + version. `render-package` also requires every `packages/<c>/package.json` to carry it (see AGENTS.md, "Versions").

**Runtime contract** (`packages/<c>/core/runtime-guard.ts`, three identical copies, `runtime-guard-copies`; the task
router keeps a copy of its own that claims on the same channel):

- `hasSubagentsApiV1`, checked at `session_start` (every factory has run by then, so the check does not depend on
  load order). `cache-lifecycle` warns once and does not keep sessions waiting on
  their children warm. `experiments` warns once (only with its settings file) and does not recognise in-memory children.
  The text is `actorMissing(...)`, printed through `warnOnce` (once per process; `ctx.ui.notify` with a UI,
  `console.warn` without).
- `guardSingleCopy`: each extension claims its component on `pi.events` at `session_start` and installs then, not at
  load. pi may load a copy and then leave it out of the final extension set: in a project with its own settings it
  loads the user-scope extensions first, before the project is trusted, and drops those that a project entry
  replaces, without unsubscribing them. Only a copy in the final set gets `session_start`, so a claim made at load
  would let a copy that never starts silence the one that does. The first copy to start wins (pi's order: an
  extension in a directory, such as the Nix route's links, before the packages, and among packages a project one
  before a user one). A later copy in the same runtime registers nothing and warns once (`loadedTwice`). The
  install's own `session_start` handlers are run by the guard right after it, because pi snapshots its handlers for
  each emit.
  Limits: an install must not register flags or providers (pi reads both before any `session_start`, and resolves
  `--model` then), and a host that never binds the extensions (no `session_start`, as an SDK host that skips the bind)
  installs nothing. An install that throws keeps its claim and stays inert for the session: its own handlers and bus
  listeners are silenced, a later copy warns instead of installing a second (partial or full) set, what pi cannot take
  back (a command, a tool) stays registered, and the error reaches pi as an extension error. Several failing held
  `session_start` handlers reach pi as one `AggregateError` naming all.
- `experiments` is opt-in on both routes: inert without `<agentDir>/experiments/settings.json` (no arm, no
  `assignments.jsonl`, no warning). The Nix module writes the file whenever `experiments.enable` is set
  (`{}` becomes `{"mode": "explore"}`, N4).
- Nix route deltas: N2 the actor-missing warnings are runtime warnings as well; N3 the single-copy guard; N4 the
  settings file; N5 the sources of the three packages (N1, `task_verdict` at `session_start`, left with the router).

Without the actor the package prints the warnings and keeps working; with pi-setup's patched actor next to it none appears
(`pi-install-actor`). The package checks load pi 1.6 offline (`pi -p`); they find the loaded extensions by pi's
`PI_TIMING=1` factory lines, an undocumented output pinned to the locked `pkgs.pi-coding-agent`: a pi that no longer
prints the block fails them with one message ("pi printed no PI_TIMING block").

## Patched upstreams

A component built from an upstream repository takes it as a `flake = false`
input. Its patches live in `patches/<input>/` under the file names of the author's system configuration, so
the derivation is that configuration's, bar two one-line differences (see "Resync"); `homeModules.default` hands the input to the
component as its internal option `src`, and the registry entry's `checkPath`
points into `src`.
Since 0.3.2 pi-infinite-context is built unpatched (`packages/infinite-context/package.nix` copies the input):
`patches/pi-infinite-context/` holds only the upstream's `LICENSE`, which `NOTICE` names.

## Checks

| Check | Covers |
|---|---|
| `module-eval` | Home Manager evaluations: exports, options, registry, piSettings rendering, assertions with their negative cases, the skill text, the skill↔meter contract, soft-dependency warnings, a typical combination, the README's example (`checks/module-eval/fixtures/readme-example.nix`) |
| `pi-settings-migrate` | the piSettings script: the ported cases, bytes equal to the former script, the op table |
| `npm-deps` | the shared npm lock (`checks/npm`) installs the declared toolchain |
| `typecheck-harness` | the `tsc` runner accepts and rejects what it must |
| `bench` | the bench's own tests (`node --test`), run when its code builds |
| `typecheck-bench` | `tsc --strict` over the bench |
| `token-meter` | the token meter's own tests (`node --test`), run when it builds; they include the runtime guard's (token-meter's copy is the reference) and the claim protocol shared with the router |
| `typecheck-token-meter` | `tsc --strict` over the token meter |
| `home-files` | the rendered sources exist and are what pi and the harnesses read: the extension, `LOGS.md`, both commands on an empty agent dir, the skill directory, the cache-lifecycle and experiments directories, cacheLifecycle's op through the activation's script, infinite-context's rendered settings through the extension's own parser |
| `iface-harness` | the interface-comparison harness accepts a satisfied copy and rejects an unsatisfied one |
| `iface-subagents-bench-probe` | the bench probe's copy of `__subagentsApi_v1` is satisfied by the provider's `SubagentsApiV1` (here and below: the `pi-setup` input's patched actor-subagents) |
| `cache-lifecycle`, `experiments` | each package's own tests (`node --test`), run when it builds |
| `typecheck-cache-lifecycle`, `typecheck-experiments` | `tsc --strict` over each package |
| `iface-subagents-cache-lifecycle`, `iface-subagents-experiments` | their copies of `__subagentsApi_v1` are satisfied by the provider's `SubagentsApiV1` |
| `internal-channel` | the internal channel `pi-economics:levers:v1`: the experiments engine's payload (`Levers`), query and lever states against the copies token-meter (`core/channel.ts`) and cache-lifecycle (`core/api.ts`) keep, both ways (every key a copy reads is one the engine sends), and the event names |
| `infinite-context` | pi-infinite-context's tests, unpatched: upstream's suite without its `fast-check` test files, on the shared lock; `overlay-foreign.test.ts` and `integration.test.ts` (`index.ts` driven through its event handlers with stand-ins for pi's packages, reading the settings the module renders: a top level and an exact `modelOverrides` key, a key without `/` matching no model, a seeded record held); the greps on `index.ts` (no fold hint, no `__piExperimentsApi_v1`) |
| `ic-seed-contract` | the seed contract of infinite-context's limit on the real code of the extension (unpatched), the experiments engine with its add-on and token-meter's shell: the seed's record shape, adopted (confirmed in the levers line), a fixed number (refused up front), a range the extension does not adopt (planted refusal: refused, source `ext`, in the levers line), a model switch (re-seeded in the new range; a switch within one range seeds nothing), and the add-on's resolution (exact `modelOverrides` key, else the top level, else 150000) equal to the extension's `parseSettings` over a generated table |
| `context-chain` | cache-lifecycle's masks (`maskOnCold`) and infinite-context's fold overlay (unpatched) in one request, with token-meter's system hash, their handlers chained as pi 1.4 chains them (`context` handlers, then `context_with_system` ones) in the module's `loadOrder` and in the package route's order (the root manifest's extensions, then infinite-context): a cold resumed session with a fold sends the folded request with the masks applied after it (they never name a folded message) and the system message unchanged, also when the branch holds masks of folded messages, and a warm request repeats it; 0.3.2's masks, a `context` handler before infinite-context's, make the overlay refuse the request (`ProjectionMismatchError`), the bug of 0.3.0 to 0.3.2 |
| `iface-infinite-context-seed` | the extension's `Settings` is assignable to the engine's copy of the seed record (`IcRecord`): a type-shape check only (an optional field dropped or renamed upstream is `ic-seed-contract`'s to see) |
| `typecheck-infinite-context` | `tsc --strict` over the unpatched `extensions/` without upstream's `fast-check` test files (the shared lock does not hold `fast-check`) and without its `tsconfig.json` |
| `session-entry-contract` | the engine's real code and a fixture extension that adopts a recorded session entry the way infinite-context does (`checks/session-entry-contract/entry-ext`, a neutral stand-in) in one fake runtime: a level the target can adopt reads back `confirmed`, one it redraws `refused` with its own value; with no target the seed stands (the seed-tier limit) |
| `dependency-direction` | no file of `patches/`, the built infinite-context or the patched actor mentions a `pi-economics:` channel or the removed `__piExperimentsApi_v1`: extensions never depend on pi-economics (the router stays out: it shares the claim channel; its dead read of the global is gone from task-router 0.3.0) |
| `state-contract` | `experiments/state.json` between the analyser and the engine: token-meter's writer (`nextState`) writes each v2 design's `disabled` and `posterior` under `designs.<id>.<stratum>`, and experiments' `designState` reads them back from that place (another stratum or design reads nothing; the flat keys are never read for a v2 design). Both sources side by side: packages import no other. |
| `log-contract` | every log writer through `pi-analyse --check` and a full report; the router's writer is the `pi-task-router` input's, at its outcome log version (v2 from 0.3.0: an E0 session and its resume, a session outside E0, a merge with what a revert needs, no spawn `arm`; from 0.4.0: a `/profile` switch, the main session's `sessionId` on the real gate's and plan's lines; local-first sessions on temporary git repositories through the router's real gate, work tree and size hints (node, split, size crossing, review lines with the session's arms and their own E3 draw, merge lines joined by `reviewId`), whose E3 units and branches the report must count; from 0.5.0: a triggered E0b spawn and its refuse line (an E0 v2 session's unit chain), the E0 v1 sessions written as router 0.4.0's (an E0 v1 session starts under a router before 0.5.0), the local-first sessions' `mqueue` lines matching their merges and their `contact` lines joined to their reviews by `reviewId`, with the router's random spot-checks off (`spotCheckShare` 0) so the review lines are fixed; two E17 review units of router 0.8.0 (a binding one that fell back from qwen to the cloud reviewer, and an advisory one that failed twice), each with its merge and its Opus shadow and stamped 8 days back, which the E17 harm rule must join; and one line per value of the router's exported lists, written by its own builders (synthetic: they prove the reader knows the value), so a value the render lacks fails (a whole new key: `render-package`); from 0.5.0 the six events it added, `refuse`, `lqueue`, `contact`, `ladder`, `quota`, `mqueue`, each one line per value) |
| `iface-quota-wait-meter`, `iface-quota-wait-cache-lifecycle` | token-meter's copy of the quota waiter's `QuotaWaitEvent` and cache-lifecycle's of its `QuotaWaitRegistryV1` are satisfied by the `pi-quota-wait` input's types |
| `iface-warming-decision-meter` | token-meter's copy of cache-lifecycle's warming decision (channel `pi-economics:warming-decision:v1` and payload `WarmingDecision`) is satisfied by cache-lifecycle's `WarmingDecisionWire` |
| `quota-wait-contract` | the `pi-quota-wait` input's real event builders (every source, both outcomes, every cancel and skip reason) through token-meter's shell: each written line is the event with `phase` for `type`, the joins and `billing`, and passes `pi-analyse --check` |
| `leak`, `leak-selftest` | no e-mail addresses, named home paths (`/home/<name>`), `git+ssh` URLs, private (RFC 1918) or Tailscale addresses, LAN host URLs (`http://<one-label host>`, not `localhost`) or names under `.local`, `.lan`, `.home.arpa`, `.ts.net` in tracked files (a worktree's `.git` file is skipped) |
| `license` | `LICENSE` is MIT, every package declares MIT, `NOTICE` has a section per upstream in `patches/` (its `LICENSE` at least) and none for another, and each licence text it names (`Licence text: <path>`, `checks/npm/LICENSE` among them) carries the MIT permission notice |
| `boundary`, `boundary-selftest` | no file's content (binary files too), file name or directory name names an extension this repository does not ship, in the spellings `x-y`, `x_y`, `xy` and `xY` (case ignored); `NOTICE`, `LICENSE`, the root `flake.lock` and `patches/<input>/LICENSE` are skipped, the patches themselves are scanned; the selftest has a hit and a near miss for each kind of place |
| `render-package` | the committed `package.json` is the render of the module (AC2), and `packages/token-meter/core/router-lists.json` the `pi-task-router` input's exported lists |
| `pi-package-manifest` | the manifest's laws, each reported under its own name (AC3) |
| `pi-install-smoke` | `pi install ./pkg` offline: settings entry, `pi list`, every manifest extension loads, cache-lifecycle warns once, no task router loads, experiments stays inert (AC1) |
| `pi-git-route` | the npm step of a git install (`--omit=dev --legacy-peer-deps`) is a no-op offline (AC10) |
| `pi-install-actor` | the package next to pi-setup's patched actor: the actor and every manifest extension load, no actor-missing warning (AC5) |
| `pi-install-duplicate` | the package next to the Nix links: one `loaded twice` per component, exactly one bound copy (cache-lifecycle's actor warning appears once), no tool conflict, pi's skill loader reports the collision (AC7) |
| `pi-install-scope-replaced`, `pi-install-scope-both` | the package in two scopes of a trusted project (user `pi install` plus `.pi/settings.json`): where the project entry replaces the user's package, no `loaded twice` and one bound copy; where a second copy joins it, one `loaded twice` per component and one bound copy (AC7, review M1) |
| `pi-install-subset` | the README's filter loads only the listed extensions (AC4) |
| `bins-smoke` | `npm install -g <dir>` offline, both CLIs run through an explicit node, the shipped shebang, the `node_modules` failure the README states (AC9) |
| `runtime-guard-copies`, `iface-subagents-runtime-guard` | the three `runtime-guard.ts` copies equal token-meter's (AC8), whose claim channel line stands verbatim in the `pi-task-router` input's copy too; `SubagentsApiV1` satisfies their `SubagentsApiShape` |
| `nix-route-smoke` | the Home Manager route's agent directory under real pi: every extension loads, no duplicate or missing-actor warning, `task_verdict` active (pi-setup's actor and the router as registry entries from the `pi-setup` and `pi-task-router` inputs' packages; the router's claim and the three copies' share one channel), experiments' settings file (AC15) |
| `identity-shim-probe` | the pinned pi still needs cache-lifecycle's `identityShim`: one offline session (pi-ai's faux provider) without the shim loses its warming run with "conversation context changed" once pi rebuilds a context that held a custom message, one with the shim keeps it; fails when a pi update fixes that (the shim may then go) |
| `load-order` | pi-economics' components start before every other extension that is not built in, infinite-context before cache-lifecycle, under real pi 1.6 offline: the Home Manager route's links (main and child), an auto-discovered probe, two installed packages in `packages` order, an entry the owner listed before the activation ran, and a model switch before the seed (redesign §7.6) |
| `iface-objective-experiments-token-meter`, `iface-objective-token-meter-experiments` | the analyser's copy of the experiments `Objective` literal set equals the setting's, both ways |
| `doc-pointers` | the documents point at what exists (every code span naming a file or directory of this repository, every relative link, each against its owner's sources) and say what the redesign changed: a row here for every check, the headings and terms the token-economics document must carry, what it replaced said nowhere; the moved router specification, the moved actor and the router's rules are in no document |

How to run them: `AGENTS.md`, "Commands".

## Resync with the original system configuration (M6.0)

That configuration moved the shared upstreams and the npm lock after the first
milestones copied them, so M6 resynced them first: the lock nodes `nixpkgs`
and `home-manager`, the shared npm lock (`checks/npm`, now pi 1.3.0 with
vitest and TypeScript 6), `pi-actor-subagents`, its check and its patches (the
actor with all its patches has since moved to pi-setup). Three patches that earlier documents name no longer exist, because
the upstreams or pi absorbed them: actor-subagents' `first-turn` (pi 1.2.0
runs `before_agent_start` for extension-triggered runs), infinite-context's
`foreign-messages` (upstream matches the projection as an ordered
subsequence; `overlay-foreign.test.ts` pins that) and the retry component's
`print-mode` (upstream 0.11.0 retries print and json sessions inline; the
component itself has left since, see `retry` above). Where its patch could not be taken byte for byte,
the difference is one line: the fake `SessionLike` in the spawn-policy
patch's test carries a double cast (`tsc --strict` rejects it otherwise), and
the reminders patch's comment named no private path (that patch is gone since 0.3.2).
