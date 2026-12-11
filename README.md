# pi-economics

The [pi](https://github.com/earendil-works/pi) coding agent's token-economics
stack as Home Manager components: a meter that logs every provider request in
the unit that binds your setup (subscription quota, API-equivalent dollars,
local machine time), per-session online experiments over pi's own settings and
the extensions you run, prompt-cache and context-window management, and a
bench to measure all of it on your own work. Scope: a purely exploratory
framework ([docs/scope.md](docs/scope.md)). The task router that picks the
cheapest member that can do a job, with its local mode and research, is a flake
of its own, [pi-task-router](https://github.com/GRBurst/pi-task-router)
(`programs.piTaskRouter`; a definition of the former
`programs.piEconomics.taskRouter` fails with that pointer). The patched
pi-actor-subagents that two components use is
[pi-setup](https://github.com/GRBurst/pi-setup)'s
(`programs.pi.actorSubagents`; the former
`programs.piEconomics.actorSubagents` fails likewise). The former `retry`
component is gone: pi's native retry (its `retry.*` settings) handles
transient errors, and a definition of `programs.piEconomics.retry` fails
saying so. Waiting out a quota window is the job of the quota waiter, an
extension of its own that is not part of this repository; the token meter
logs its waits and the analysis shows them in the Budget. Each component is
an option under `programs.piEconomics` and is off until you enable it (the
`piSettings` migration of pi's `settings.json` is the one default-on switch,
see Requirements).

## Components

| Option | What it does |
|---|---|
| `tokenMeter` | one JSON line per provider request (tokens, cost, billing class, timing, quota headers, retries; no prompt text) and the value and source of every lever in force; `meter-report` and `pi-analyse`, whose report opens with the budget (quota windows, calibration, spend, local cost) |
| `analysisSkill` | an agent skill that runs `pi-analyse` and proposes decisions from the logs |
| `cacheLifecycle` | elides stale tool results and thinking after the prompt cache expired; cache warming |
| `experiments` | one randomized arm per main session, per setup (stratum) with its own objective; assigns levers through add-ons and reads each back (confirmed, refused or unverified) |
| `infiniteContext` | pi-infinite-context, upstream and unpatched: folds of the agent's own conversation; fold-reminder limits (a number or a range) for all models and per exact model |
| `bench` | `pi-bench` and `bench-report`: arms, blind judges, bootstrap reports, process-scope pi levers |
| `piSettings` | idempotent edits of pi's mutable `settings.json` that the components contribute, among them the load order (the components start first) |

Every option, its default and its effect: [`docs/pi-economics.md`](docs/pi-economics.md).
What is logged and measured, and how to run the reports and the bench:
[`docs/pi-token-economics.md`](docs/pi-token-economics.md); the log formats:
[`packages/token-meter/LOGS.md`](packages/token-meter/LOGS.md).

## Use

Add the flake as an input and let it follow your `nixpkgs` and `home-manager`
(its one upstream extension, pi-infinite-context, is a `flake = false` input,
built unpatched since 0.3.2: the options follow the settings file of the
revision in this flake's `flake.lock`, and a revision of yours must be
upstream 9c08a04 or later, which an assertion checks; the inputs `pi-setup`
and `pi-task-router` serve its checks only):

```nix
inputs = {
  nixpkgs.url = "github:nixos/nixpkgs/nixos-unstable";
  home-manager = {
    url = "github:nix-community/home-manager";
    inputs.nixpkgs.follows = "nixpkgs";
  };
  pi-economics = {
    url = "github:GRBurst/pi-economics";
    inputs.nixpkgs.follows = "nixpkgs";
    inputs.home-manager.follows = "home-manager";
  };
};
```

Import `inputs.pi-economics.homeModules.default` in your Home Manager
configuration (for example `home-manager.sharedModules =
[inputs.pi-economics.homeModules.default];`) and enable what you want:

<!-- checked: checks/module-eval/fixtures/readme-example.nix -->
```nix
{
  programs.piEconomics = {
    # Children are metered and kept warm when pi-setup's patched
    # actor-subagents (programs.pi.actorSubagents) is in the registry.
    tokenMeter.enable = true;
    cacheLifecycle.enable = true;
  };
}
```

The agent directory defaults to `~/.pi/agent`;
`programs.piEconomics.agentDir` moves it.

The patched actor-subagents comes from pi-setup: its `homeModules.default`
with `programs.pi.actorSubagents.enable = true`, and its economics bridge
`homeModules.piEconomics`, which forwards `programs.pi.extensions` (the
actor's entry included) and `programs.pi.agentDir` to
`programs.piEconomics.extensions` and `agentDir` and hands the
children's list (`childExtensions`) back to the actor's settings file (a
pi-setup that does not forward a moved `agentDir` leaves the components out of
it). The components see the actor when `programs.piEconomics.extensions` has an entry
`actor-subagents`; without one, `cacheLifecycle` and `experiments` warn.

## Upgrading to 0.15.0

Nothing to change; pair it with pi-task-router 0.9.0 or later (this repository's checks lock v0.9.0; older routers still work, their
logs just carry no `preferred`). token-meter reads the router's new optional spawn field `preferred` (a kind's preferred member) and the
reports use it: the E1 table gains the request's model and *after another model* (a swap on a server the members share), the planned →
executed matrix names the member a `qwen` task started on, and E0b prints the as-used arm by started member and a 2×2 of draft ×
started on the preferred member (descriptive: `preferred` is post-treatment under E0, never a covariate). E0b leaves `planned` out of
the Lin model while it is a function of `kind` in an arm, which a preference makes it. Router 0.9.0 changes the system prompt: the
next request of each resumed session is one `prefix` cache miss, so analyse the periods before and after the deploy apart (`--since`).

## Upgrading to 0.14.1

Nothing to change. token-meter no longer writes a phantom warming line after a hooked session's branch summary; no setting changes.

## Upgrading to 0.14.0

Nothing to change. cache-lifecycle now also stops warming a session with the 1 h cache lifetime while it streams (a long tool
call, a wait for a reply), as it already did when idle: the 1 h write covers any wait under 60 minutes, and pi's 60-minute
streaming age cap ended those pings anyway. With `childCacheTtl = "1h"` the 4.5-minute pings of children stop; 5-minute
sessions are unchanged. The price: a streaming wait of 60 to about 118 minutes now misses once (a 1 h rewrite), where the
pings would have kept the cache. `mainCacheTtl` is an experiment factor: the 1 h arms of a v4 experiment change again with the
same design id, so analyse the periods before and after the first `retention-1h-streaming` line (or the 0.14.0 deploy) apart. The meter's `warming-decision` lines carry the new reason `retention-1h-streaming`; the idle one
(`retention-1h-idle`) and the *Resume after 1 h idle stops* table of `pi-analyse` are as before.

## Upgrading to 0.13.0

Nothing to change. cache-lifecycle's new setting `childCacheTtl` (`"5m"` default, `"1h"`) gives child sessions the 1 h cache
lifetime; with it an idle child gets no idle warming ping (a streaming child, in a long tool call, still does). Turn it on only
with subscription billing (on API-key billing a 1 h write costs 2x the input price, 1.6x a 5 min write; on Max a 1 h write measured
about the same quota as a 5 min write, 2026-12-08). (The idle stop of a 1 h session is the 0.7.0 rule, included.) `"5m"` leaves pi's request as it is, so
`PI_CACHE_RETENTION=long` still yields 1 h. The meter's fold ledger now takes a 1 h TTL from a request that wrote 1 h (also for
a main whose 1 h comes from the setting), so a 1 h child's folds are no longer counted cold after 5 minutes.

## Upgrading to 0.12.0

Nothing is required; the schedule is opt-in. To run `pi-analyse` on a timer, set
`programs.piEconomics.tokenMeter.analyse.schedule.enable = true` (needs `tokenMeter.enable` and Linux): a systemd user timer
writes a report to `<agentDir>/reports` every Monday at 06:00 UTC (`onCalendar`, default `"Mon 06:00 UTC"`), covering everything up
to yesterday (UTC) through `pi-analyse --until yesterday`. A user timer runs only while your user manager runs (you are logged in, or
`loginctl enable-linger`); `Persistent` runs a missed run at the next start. `repos` and `extraArgs` (only `--since YYYY-MM-DD` and
`--repo /absolute/path`) extend the command; `--apply` is never run by the timer.

Every report now records its inputs: JSON `inputs` and a `## Inputs` section name each log and settings file with its size and
SHA-256, each configured repository's HEAD and branch refs, and the token-meter version. With `--until`, the time-dependent judgements
(the 7-day revert windows, E17's looks) are read as of the end of that day (`--until` was already capped for the revert windows in
0.11.0; the report now also records that instant as `inputs.asOf`). Whole-log sections still count lines after that day, so a
rerun gives the same report only on the same inputs (compare the manifests).

In an interactive pi session (the terminal, or an RPC front-end such as pi-web) a new session start shows one warning line when the
newest report holds an E17 STOP or PAUSE FOR OWNER REVIEW you have not been shown yet. Each finding is shown once; the findings shown are
listed in `<agentDir>/reports/.notice-seen.json` (delete the file to see the line again). The notice shows even with metering switched off,
sends no request and changes no setting.

## Upgrading to 0.11.0

Nothing to configure; pair it with pi-task-router 0.8.1 or later (this repository's checks lock v0.8.1 before 0.15.0).
The meter reads the router's `lqueue`, `mqueue` and `quota` lines, and the meter's `quota-wait` lines,
into a new `## Router waits` section (JSON `routerWaits`); with router 0.8.0 and `repos` set, the `## E17 harm rule` section
(JSON `e17Harm`) judges the local qwen reviewer against the pre-registered rule of the router's spec §2.7. The E17 section
recommends and never switches: a STOP or a `PAUSE FOR OWNER REVIEW` line is the owner's decision. Two readings of the rule are
the owner's to confirm: the pause window (7 days, as for PA-2) and the stratum of a shadow (the review its `of` names).

Router quality and E0b now measure a leaf merged into a parent node's branch on its final target, so a revert of a leaf's
commit counts at each level (nested rows); `--until` reads git as of the end of that day. A leaf whose parent was rebased
(the router's MQ-2) is not measurable: the summary says how many. Router 0.8.1 writes derived `threshold` lines (utilization 1)
for a claim-only quota rejection; the schema is unchanged.

## Upgrading to 0.10.0

Nothing to change; pair it with pi-task-router 0.8.0 or later (this repository's checks lock
v0.8.0). Router 0.7.0 and 0.8.0 add the experiment factors E6–E11 and E14–E18 (all off by
default) as arm keys on existing lines; no new event, field or enumerated value. Router quality
no longer counts E17's Opus shadow reviews (`sample: "shadow"`) as gate review runs; a review's
`attempt` may reach 5 and `fallback: "local-unavailable"` is now written
(`packages/token-meter/LOGS.md`).

## Upgrading to 0.9.0

Nothing to change; pair it with pi-task-router 0.6.0 or later (this repository's checks lock
v0.6.0). From router 0.6.0 a `mode: "local"` session is a local-first one: its `session` line says
`profile: "local-first"` and carries arms, so it enters the factor tables like any local-first
session; lines of routers before 0.6.0 keep `local-mode` and stay out of them
(`packages/token-meter/LOGS.md`).

## Upgrading to 0.8.0

Nothing to change; pair it with pi-task-router 0.5.0 or later (this repository's checks lock
v0.5.0). The readers take 0.5.0's lines: the events `refuse`, `lqueue`, `mqueue`, `contact`,
`ladder` and the router's `quota` lines, E0 v2's `E0b` arm levels, the new enumerated values of
the older events, and `pi-analyse --check` knows them all. Router quality gains *Local-first
events* (counts, no rates; JSON `routerQuality.lfEvents`), Router arms gains *E0b*, the
cloud-only reference drawn per triggered task chain, with its gate line (JSON
`routerArms.e0v2`). E0 (v1) stays for sessions of routers before 0.5.0 (`packages/token-meter/LOGS.md`).

## Upgrading to 0.7.0

Nothing to change. cache-lifecycle stops the idle warming of a session whose requests carry
the 1 h cache lifetime, as pi's own 1 h tier would (under both `warmPolicy` levels), and drops
its own 60-minute warming cap, which pi's limits always beat. Every warming decision becomes a
`warming-decision` line of the meter (no request), and the report's Cache section gains
*Warming by state*. Experiment v4's `mainCacheTtl = 1h` arms change with this release while
the design id stays: analyse with `pi-analyse --until` and `--since` around the day 0.7.0
first ran, its first `warming-decision` line (`packages/token-meter/LOGS.md`, *Designs*).

## Upgrading to 0.6.0

Nothing to change. The token meter writes the quota waiter's events
([pi-quota-wait](https://github.com/GRBurst/pi-quota-wait) 0.1.0 or later, loaded beside it) as
`kind: "quota-wait"` lines, which every request reader skips; the Budget gains a *Quota waits*
table (wall and session time per provider, window and reset, resumed, cancelled and interrupted
waits, skips), or the line "Quota waits: not observable" without such lines. `pi-analyse --check`
knows the new lines. cache-lifecycle leaves the warming decision to pi in every session of a provider
the waiter is waiting on, and the bench turns the waiter off in its runs. Without the waiter nothing
changes but that one report line.

## Upgrading to 0.5.0

Nothing to change; pair it with pi-task-router 0.4.0 or later (the contract reads its
`ARRAY_FIELDS_V2` export). The readers take the router's 0.4.0 lines: the events `profile`,
`node`, `split` and `crossing`, the local-first gate's `review` and `merge` fields, and the
optional `sessionId` on the gate's and the work tree's lines. Router quality gains a work-tree
section, splits review rows into binding and advisory, counts E3 by review unit (a branch
takes its first unit's level), and lists sessions switched by `/profile` as data-quality items.
In the report's JSON, `routerQuality.reviews[].fallback` is renamed `retries` (attempts ≥ 2), beside the new
`binding`; older routers' lines are read as before.

## Upgrading to 0.4.0

Nothing to change; pair it with pi-task-router 0.3.0 or later. The readers take the
router's outcome log v2 (`v: 2` lines, the `session` event with its E0 arm, the merge
fields `base`, `target`, `repo`, `repoId`) beside v0 and v1 lines. The router's value
lists reach token-meter as `packages/token-meter/core/router-lists.json`, generated
from the router input by `nix run .#render`. A forced spawn in a cloud-only (E0)
session is left out of E0 analyses (`packages/token-meter/LOGS.md`). With an older
router nothing changes: its v1 lines are read as before.

## Upgrading to 0.3.4

A fix, nothing to change. token-meter logged an aborted request (Esc, or pi
giving up its retries) as a successful one: `status: 200` and no tokens. It
now writes meter line `v: 3`, marks such a turn `aborted: true` (`status:
"error"` when it got no response headers and no tokens), and never takes the
next request for a retry. `pi-analyse` and `meter-report` count an aborted turn
neither as a request nor as an error and show it apart; its tokens and $ still
add up. Older lines (v0 to v2) with a numeric status and no token at all are
read as aborted (`packages/token-meter/LOGS.md`, *Aborted turns*), so request
counts, active hours and local machine time of past periods drop slightly.

## Upgrading to 0.3.3

A fix, nothing to change. With `cacheLifecycle`'s `maskOnCold` on (an
experiment arm turns it on too) and `infiniteContext` enabled, 0.3.0 to 0.3.2
stopped the first request on a cold cache of a session with folds (a resumed
one at once): infinite-context's overlay found a message that
cache-lifecycle had masked before it ("another context handler removed or
changed it"). A session continued after that sent its requests without its
folds, at their full size, until pi restarted or reloaded it.
cache-lifecycle now masks the folded request, on both routes: its masks run
after every `context` handler, and the Nix route also starts
`infinite-context` before `cache-lifecycle` (the next activation reorders
`settings.json`'s `extensions`). A session that stopped resumes with its folds
and the masks it wrote. In the experiment, the arms with `maskOnCold` on
carry these sessions in their 0.3.0 to 0.3.2 data: ended early or continued
unfolded, so those arms' cost is biased upward (`packages/token-meter/LOGS.md`,
design v4).

## Upgrading to 0.3.2

pi-infinite-context is upstream's again, unpatched: upstream now takes the
fold-reminder limits per model itself (its `modelOverrides`, keyed like pi's
`compaction.modelOverrides`), so the reminders patch is gone and
`infiniteContext.reminders` takes upstream's names:

- `reminders.default` was removed: its `nudgeAtTokens` and `nudgeAtPercent`
  are now `reminders.nudgeAtTokens` and `reminders.nudgeAtPercent`, the
  file's top level, for every model without an override of its own.
- `reminders.overrides` was renamed to `reminders.modelOverrides`, keyed by
  the exact `provider/modelId` only. A provider-wide key (`anthropic`) has
  no equivalent: set its values at the top level, or one override per
  model; a key without a provider and a model id fails an assertion.
- A leftover definition of either old option fails an assertion that names
  its replacement, whether `infiniteContext` is enabled or not. In
  `infiniteContext.settings`, write `modelOverrides`: the extension ignores
  the former key.
- The branch's settings record (`infinite-context:settings`) no longer
  names the rule that set the limit. A branch keeps its drawn limit per
  range: a switch to a model with the same limits (range and percentage)
  records nothing, a switch back to an earlier range takes that range's
  earlier draw again.

```nix
programs.piEconomics.infiniteContext.reminders = {
  nudgeAtTokens = 400000; # every model without an override
  modelOverrides."local/model-a".nudgeAtTokens = [100000 200000];
};
```

## Upgrading to 0.3.0

0.3.0 redesigns the measurement core; what a consumer of 0.2.0 meets:

- **Meter lines are v2** (billing class, timing, per-request retries, `levers`
  lines, compaction lines); the readers still read v0 to v2. Set
  `tokenMeter.plans` (a provider's billing class, quota windows, a local
  provider's hourly `rate`) and, for money in two currencies,
  `tokenMeter.currencyRates`: without a plan every provider counts as `api`
  and the report says so.
- **The experiment has strata**: one design and one objective per setup. The
  default cloud strata keep the three cache-lifecycle factors (the former design
  v4); the default `local` stratum draws infinite-context's fold-reminder limit,
  and only for a model whose reminder rule has a range. The v1 engine's
  `factors`, `maxArms` and `baseline` settings are not applied. The global
  `__piExperimentsApi_v1` is removed (extensions get their levers on an internal
  channel), and `experiments` loads in children too.
- **`infiniteContext.reminders`** takes `nudgeAtTokens` (a number or a range)
  and `nudgeAtPercent` (in upstream's names since 0.3.2, above); `startTokens`, `everyTokens`,
  `prices`, `cacheTtlMinutes` and `foldHint` of the earlier patch are gone (a
  definition is an unknown option).
- **`programs.piEconomics.retry` (the former pi-retry component) is removed** (a definition fails: pi's native
  `retry.*` settings handle transient errors); `taskRouter` and
  `actorSubagents` moved in 0.2.0. A leftover `piRetry` key in `settings.json`
  does nothing and can be deleted.
- **Load order**: the components start before every other extension that is not
  built in; with `piSettings.enable = false` list `loadOrder` yourself.

Every option and what a removed one says: [`docs/pi-economics.md`](docs/pi-economics.md).

## Without Nix

The repository is also a pi package: the three own extensions (token meter,
experiments, cache lifecycle) and the analysis skill, without Home Manager.
The task router is a package of its own,
[pi-task-router](https://github.com/GRBurst/pi-task-router).

```sh
pi install git:github.com/GRBurst/pi-economics@v0.15.0
```

Nix only: `bench`, the `piSettings` migration, the Home Manager options and
pi-setup's patched actor (below).

### Prerequisites

Two components use the subagent runner pi-actor-subagents through its
spawn-policy API, in part. Install the upstreams you want
yourself; their sources are in [`NOTICE`](NOTICE). pi-economics warns once when
it misses the API and switches off only what needs it.

| Package | Used by | Without it |
|---|---|---|
| pi-actor-subagents | used by `cache-lifecycle`, `experiments` | cache lifecycle does not keep sessions waiting on children warm; experiments does not recognise in-memory children (children with a session file still run their root's arm). Patched build via pi-setup's Nix module (programs.pi.actorSubagents); upstream support pending. |
| pi-infinite-context | optional | the upstream's fold reminders work as they are, limits per model included: its own `<agentDir>/infinite-context/settings.json` (`nudgeAtTokens`, `nudgeAtPercent`, `modelOverrides`), which the Nix module renders from `infiniteContext.reminders`. |

### Experiments are opt-in

`experiments` does nothing until `<agentDir>/experiments/settings.json` exists
(`~/.pi/agent/experiments/settings.json` by default). With the file, each main
session gets an arm and `experiments/assignments.jsonl` is written. The
smallest file:

```json
{ "mode": "explore" }
```

### Load a subset

Use pi's object form of a `packages` entry in `~/.pi/agent/settings.json`, or
`pi config`. This entry loads two of the three extensions:

<!-- checked: checks/pi-package/subset.json -->
```json
{
  "source": "git:github.com/GRBurst/pi-economics@v0.15.0",
  "extensions": [
    "packages/token-meter/index.ts",
    "packages/cache-lifecycle/index.ts"
  ]
}
```

### Load order

pi starts the extensions that `settings.json` lists in `extensions` and those
in `<agentDir>/extensions` before any package's, and packages in the order of
`packages`. `pi install` appends to that list: move the pi-economics entry
first in `packages`, and its components start before other packages'
extensions. Before extensions outside packages only the Nix modules put them.

### Settings worth knowing

- `cacheLifecycle` decides pi's idle cache warming only while pi's own
  `settings.json` says `"cacheWarming": "idle"` (pi's default is `streaming`).
- Children loaded by pi-actor-subagents load none of these extensions unless its
  `<agentDir>/actor-subagents/settings.json` lists them in `childExtensions`:

  ```json
  {"childExtensions": ["~/.pi/agent/git/github.com/GRBurst/pi-economics/packages/token-meter/index.ts"]}
  ```

  pi expands a leading `~` in these paths (they reach its resource loader as
  extension sources).

### The commands

`meter-report` and `pi-analyse` are `bin` entries. Install them from the clone
pi made, as a directory (npm links it, so Node's type stripping works):

```sh
npm install -g ~/.pi/agent/git/github.com/GRBurst/pi-economics
```

`npx` and `npm install -g github:…` copy the files under `node_modules`, where
Node refuses to strip types (`ERR_UNSUPPORTED_NODE_MODULES_TYPE_STRIPPING`,
measured with Node 24). Without the install, run
`node --experimental-strip-types --no-warnings <clone>/packages/token-meter/bin/pi-analyse.ts`;
git is needed for reverts: the revert figures of the router quality section read `git` from `PATH` (the Nix command carries it).

### Together with the Nix modules

When two copies of a component are loaded, the first one pi starts runs and
the other stays inert. This holds for the package next to the Nix modules and
for the package in two scopes; a copy that pi loads and then leaves out (a
user-scope package that a project entry replaces) takes no part. The inert
copy says so once at start (`pi-economics: <component> is loaded
twice`). Keep one: `pi remove <source>`, or switch the component off in Nix. The
analysis skill is then loaded twice as well:
pi reports a name collision for `pi-token-economics-analysis` and keeps one of them.

The guard needs both copies at this version or later. A Nix input older than
the package makes no claim: both copies then run, the meter logs every request
twice, and nothing is said. Remove one of them.

## Requirements

Home Manager on Linux (the checks run on `x86_64-linux`) and the pi coding
agent: the checks type-check against pi 1.3.0's packages (`checks/npm`) and
load pi 1.6 offline, the components declare `>=1.0.0`, and pi-setup's patched
actor-subagents assumes pi 1.2.0 or later. Nothing is installed or patched globally: each component is linked
into `<agentDir>/pi-economics/extensions`, a directory pi does not discover,
and the `piSettings` entry puts the links at the front of `<agentDir>/settings.json`'s
`extensions`: pi starts pi-economics' components before every other extension
of the user scope that is not built in (`experiments`, `token-meter`,
`infinite-context`, `cache-lifecycle`, then the registry's other entries by
name; pi decides where a trusted project's extensions and `pi -e` ones go), and the
actor's children get them in the same order.

`piSettings` is on by default and edits pi's mutable
`<agentDir>/settings.json` idempotently, creating it if absent: the registry
at the front of `extensions` and, with `cacheLifecycle`, `cacheWarming` set
to `"idle"`.
`programs.piEconomics.piSettings.enable = false` switches all of it off; the
components then load only once you put `programs.piEconomics.loadOrder` at the
front of `extensions` yourself (a warning says so).

## Development

`AGENTS.md` has the commands: one capped `nix build` per check, never
`nix flake check` without a memory cap, Alejandra for formatting. Every change
starts with a failing check.

Comments cite the design record and the milestone plans (`spec §n`, `HS §n`
for another design record, decisions `D…`, success criteria `SC…`, tasks `T…`,
`M…`, plans by name), review ids (`review-…`, `R…`) and commit hashes other
than the upstreams' (7 to 40 hex digits: the author's system configuration or
this repository's earlier history). They were written while the components
moved out of the author's system configuration and are kept there, not in this
repository; the citations are provenance, not required reading. The module
contract is `docs/pi-economics.md`.

## Licence

MIT, see [`LICENSE`](LICENSE). One component builds a copy of an upstream extension (unpatched since 0.3.2); its
author and licence are in [`NOTICE`](NOTICE).
