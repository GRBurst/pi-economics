# The documents that name what left in the router extraction (M3e): the log
# manual points at the router's outcome-log schema (which the router input
# really ships) and no longer carries it; the scope record is written as what
# left, and the actor is not among what stays; AGENTS.md carries no rule of
# the router or the actor, which are other repositories' now; the Gemini
# research cleanup tool is its own repository (gemini-research-cleanup, command
# gdr-clean), its specification is not here and no document points at the old
# path. (redesign M11) A pointer must point: every code span that names a file
# or directory of this repository, and every relative Markdown link, exists
# (a span on a line that names the router or pi-setup may name theirs: it must
# exist in that input's sources); every check has its row in docs/pi-economics.md;
# the prose of the redesign is there (headings and terms per document) and what
# it replaced is gone. Lines are compared whole or by prefix, and searched with
# `replaceStrings` (no regex).
{
  lib,
  pkgs,
  # The pi-task-router and pi-setup inputs (source paths).
  router,
  setup,
  # The names of every check of the flake (checks/default.nix).
  checkNames,
}: let
  root = ../.;
  lines = f: lib.splitString "\n" (builtins.readFile (root + f));
  has = infix: line: builtins.replaceStrings [infix] [""] line != line;
  anyLine = infix: ls: lib.any (has infix) ls;

  logs = lines "/packages/token-meter/LOGS.md";
  scope = lines "/docs/scope.md";
  agents = lines "/AGENTS.md";
  economics = lines "/docs/pi-economics.md";
  # Every document that could still point at the specification that moved: README, AGENTS and every Markdown file of docs/
  # (derived, so a new one is checked too).
  docFiles = ["/README.md" "/AGENTS.md"] ++ map (n: "/docs/${n}") (lib.sort lib.lessThan (lib.filter (lib.hasSuffix ".md") (builtins.attrNames (builtins.readDir (root + "/docs")))));
  documents =
    map (f: {
      inherit f;
      ls = lines f;
    })
    docFiles;
  spec = "research-cleanup-tool";
  # The scope record's lines above the "What left" heading: what stays.
  stays = lib.take (lib.lists.findFirstIndex (l: l == "## What left") (lib.length scope) scope) scope;

  # (redesign M11) Pointers. A document is a file name below the root; its lines are numbered from 1.
  # The leading lines that satisfy p, and the others.
  prefixLength = p: ls: lib.lists.findFirstIndex (l: !p l) (lib.length ls) ls;
  takeWhile = p: ls: lib.take (prefixLength p ls) ls;
  dropWhile = p: ls: lib.drop (prefixLength p ls) ls;
  numbered = ls: lib.imap1 (n: l: {inherit n l;}) ls;
  # The code spans of a line: the odd parts of its split at the backtick.
  spansOf = l: lib.concatLists (lib.imap0 (i: s: lib.optional (lib.mod i 2 == 1) s) (lib.splitString "`" l));
  isPath = s:
    lib.any (p: lib.hasPrefix p s) ["docs/" "packages/" "checks/" "modules/" "patches/" "skills/" "render/"]
    && !(lib.any (c: has c s) [" " "<" ">" "*" "{" "}" "…" ":" "$" "(" ")" "|" ","]);
  # Where a span of this line may exist: here, and in the input of a repository the line names.
  basesOf = l: [root] ++ lib.optional (has "router" l) "${router}" ++ lib.optional (has "pi-setup" l) "${setup}";
  there = bases: s: lib.any (b: builtins.pathExists (b + "/${lib.removeSuffix "/" s}")) bases;
  # The target of each relative Markdown link of a line (a `](target)` that is no URL or anchor, without its anchor).
  linksOf = l:
    lib.filter (t: t != "" && !(lib.hasPrefix "http" t) && !(lib.hasPrefix "#" t) && !(lib.hasPrefix "mailto:" t))
    (map (p: builtins.head (lib.splitString "#" (builtins.head (lib.splitString ")" p)))) (lib.tail (lib.splitString "](" l)));
  pointerDocs = docFiles ++ ["/packages/token-meter/LOGS.md" "/skills/pi-token-economics-analysis/SKILL.md" "/packages/bench/README.md"];
  # The scope record's "What left" section (up to the next `## ` heading) names paths that are gone from here, by design:
  # the line numbers it spans, [from, to).
  gone = f: ls:
    if f == "/docs/scope.md"
    then let
      from = 1 + lib.lists.findFirstIndex (l: l == "## What left") (lib.length ls) ls;
    in {
      inherit from;
      to = from + 1 + lib.length (takeWhile (l: !lib.hasPrefix "## " l) (lib.drop from ls));
    }
    else {
      from = 0;
      to = 0;
    };
  dangling = f: let
    ls = lines f;
    skip = gone f ls;
    live = lib.filter (x: x.n < skip.from || x.n >= skip.to) (numbered ls);
  in
    lib.concatMap (x:
      lib.concatMap (s: lib.optional (isPath s && !there (basesOf x.l) s) "${lib.removePrefix "/" f}:${toString x.n} points at `${s}`, which does not exist")
      (spansOf x.l)
      ++ lib.concatMap (t: lib.optional (!builtins.pathExists (dirOf (root + f) + "/${t}")) "${lib.removePrefix "/" f}:${toString x.n} links to ${t}, which does not exist") (linksOf x.l))
    live;

  # (redesign M11) The prose of the redesign: per document the headings and the terms it must carry.
  tokenEconomics = lines "/docs/pi-token-economics.md";
  # (CW review M1) The day 0.7.0 first ran: the first warming-decision line of the meter.
  firstDecision = "select(.kind==\"warming-decision\") | .ts[0:10]'";
  required = [
    {
      f = "skills/pi-token-economics-analysis/SKILL.md";
      ls = lines "/skills/pi-token-economics-analysis/SKILL.md";
      headings = [];
      terms = ["## Router arms" "## Router quality" "## Router waits" "## E17 harm rule" "PAUSE FOR OWNER REVIEW" "as-used ≥ 0.9× cloud-only" "design effect" "(heuristic" "$ not measurable"];
    }
    {
      f = "docs/pi-token-economics.md";
      ls = tokenEconomics;
      headings = ["## Units and money" "### Local cost and currencies" "## Strata, designs and objectives" "## Levers, add-ons and read-back" "### Bench process levers" "## Load order" "## Quota waits" "## Warming decisions"];
      terms = ["API-eq $" "cash $" "est. points" "machine hours" "currencyRates" "not measurable" "intention to treat" "per-protocol" "refusal rate" "`confirmed`" "`refused`" "`unverified`" "`session-entry(" "`target`" "`infinite-context.nudgeAtTokens`" "`pi.compaction.reserveTokens`" "`ensurePrefix`" "quota waiter" firstDecision];
    }
    {
      f = "docs/pi-economics.md";
      ls = economics;
      headings = ["## Removed and moved options" "## Quota waits"];
      terms = [
        "quota waiter"
        "`retry`"
        "`taskRouter`"
        "`actorSubagents`"
        "`e1SplitAt`"
        "`--repo`"
        "a whole new key: `render-package`"
        "`pi-economics:warming-decision:v1`"
        "pi's own 1 h schedule"
        # (PE-3 T24) log-contract against router 0.5.0: the E0b unit chain.
        "a triggered E0b spawn and its refuse line"
        # (PE-3 review n7) E0 v1 sessions start under any router before 0.5.0.
        "an E0 v1 session starts under a router before 0.5.0"
      ];
    }
    {
      f = "docs/scope.md";
      ls = scope;
      headings = [];
      terms = ["quota waiter"];
    }
    {
      f = "README.md";
      ls = lines "/README.md";
      headings = [];
      # The upgrade notes of the current release (the heading names its version).
      headingPrefixes = ["## Upgrading to "];
      terms = ["quota waiter" "git is needed for reverts"];
    }
    {
      f = "packages/token-meter/LOGS.md";
      ls = logs;
      headings = ["### Analysis: router arms (PA-1)" "### Analysis: router quality (PA-2)" "### Analysis: router waits (PA-3)" "### Analysis: E17 harm rule (PA-4)" "### Warming decision lines" "### Analysis: warming by state"];
      # A fetch does not move the local target branch, which is all the revert analysis reads (pa-cd mi8). (PE-2 review L4) The JSON of the
      # review rows and E3's units is documented.
      # (CW) the warming decisions: the line's reason of the 1 h rule, its no-request kind list, the v4 split by date.
      terms = [
        "quota waiter"
        "Only the local target branch is read"
        "`routerQuality.reviews[].binding`"
        "`routerQuality.reviews[].retries`"
        "`routerQuality.e3`"
        "`retention-1h-idle`"
        "`retention-1h-streaming`"
        "`NON_REQUEST_KINDS`"
        "`b4d458675108` stays"
        firstDecision
        # (PE-3 T22b) the Data contract of router 0.5.0: a refuse line is a unit without a child.
        "a `refuse` line has no `parentSessionId`"
        # (PE-3 T23) the Local-first events of Router quality, and the router quota line is not the meter's.
        "`routerQuality.lfEvents`"
        "not the meter's quota-wait line"
        # (PE-3 review m3) hint trips are the router's TRIPS list.
        "the trips the router exports from 0.5.0 (`TRIPS`)"
        # (PE-3 T21c) E0 v2 per task chain: its section of Router arms.
        "`routerArms.e0v2`"
      ];
    }
  ];
  # What the redesign replaced, said nowhere as present: (document, phrase) pairs.
  replaced =
    [
      {
        f = "packages/token-meter/LOGS.md";
        t = "does not inherit its arm again";
      }
      # (QW5.T8) The meter reads the quota waiter's events: its metering is no promise any more.
      {
        f = "README.md";
        t = "its waits ships after 0.3.0";
      }
      {
        f = "docs/pi-economics.md";
        t = "both ship after 0.3.0";
      }
      {
        f = "docs/pi-token-economics.md";
        t = "addition that ships after 0.3.0";
      }
      {
        f = "docs/scope.md";
        t = "neither is the meter's reading of its events";
      }
      {
        f = "docs/scope.md";
        t = "The quota waiter and its metering come after 0.3.0";
      }
      {
        f = "skills/pi-token-economics-analysis/SKILL.md";
        t = "Quota waits are not measured yet";
      }
      {
        f = "packages/token-meter/LOGS.md";
        t = "will emit events that the meter";
      }
      {
        f = "packages/token-meter/LOGS.md";
        t = "hides reverts: fetch";
      }
      {
        f = "docs/pi-token-economics.md";
        t = "task-router and experiments are main";
      }
      {
        f = "docs/pi-token-economics.md";
        t = "`maxArms: 16`";
      }
      {
        f = "README.md";
        t = "two patched upstreams";
      }
      {
        f = "README.md";
        t = "Three components build patched copies";
      }
      {
        f = "docs/scope.md";
        t = "nothing here implements it";
      }
      # The removed component is named only as removed (a migration sentence the upgrader searches for).
      {
        f = "docs/pi-token-economics.md";
        t = "pi-retry";
        unless = ["removed" "former" "left" "gone"];
      }
      {
        f = "README.md";
        t = "pi-retry";
        unless = ["removed" "former" "left" "gone"];
      }
      {
        f = "docs/pi-economics.md";
        t = "pi-retry";
        unless = ["removed" "former" "left" "gone"];
      }
      # (redesign M11, review) What the review found overclaimed or stale.
      {
        f = "docs/pi-token-economics.md";
        t = "listed as not observable with the reason";
      }
      {
        f = "docs/pi-token-economics.md";
        t = "ineligible session's row says why";
      }
      {
        f = "skills/pi-token-economics-analysis/SKILL.md";
        t = "a reason: no matching stratum, mode off";
      }
      {
        f = "packages/token-meter/LOGS.md";
        t = "of a run before 2026-11";
      }
      {
        f = "modules/experiments.nix";
        t = "fractional-factorial arm per";
      }
      {
        f = "packages/experiments/package.json";
        t = "ractional-factorial arm per";
      }
      {
        f = "README.md";
        t = "still start first";
      }
      # (0.3.2) pi-infinite-context is upstream's, unpatched: overrides per exact
      # model only, no provider rules, no reminders patch; the old option names
      # only as renamed or removed.
      {
        f = "README.md";
        t = "pi-infinite-context with one patch";
      }
      {
        f = "docs/pi-token-economics.md";
        t = "1 patch in `patches/pi-infinite-context/`";
      }
      {
        f = "docs/pi-economics.md";
        t = "reminders patch";
        unless = ["0.3.1" "dropped" "gone"];
      }
      # (0.3.2) The tools of upstream 0c7f021: `to` is required (9f74dda), the
      # map has one line per tool unit with bare ids (f7d598d), no unfold tool.
      {
        f = "docs/context-folding.md";
        t = "`{from, to?, summary}`";
      }
      {
        f = "docs/context-folding.md";
        t = "defaults to `from`";
        unless = ["used to"];
      }
      {
        f = "docs/context-folding.md";
        t = "`[#id] <role>";
      }
      {
        f = "modules/infinite-context.nix";
        t = "context_unfold";
      }
      # (PE-2) log-contract writes a line per value of the router's lists by itself: no rule asks for one by hand.
      {
        f = "AGENTS.md";
        t = "plus a `log-contract` line for the new value";
      }
      # (PE-2 review L3) the lines come from the enumerated lists only; FACTORS' levels are render-package's.
      {
        f = "AGENTS.md";
        t = "writes a line for each value of the router's lists";
      }
      # (CW) cache-lifecycle has no warming cap of its own (pi's limits bind first), and `native` is pi's rule except an idle
      # session whose requests carry the 1 h lifetime.
      {
        f = "docs/pi-token-economics.md";
        t = "warm; capped";
      }
      {
        f = "packages/cache-lifecycle/core/settings.ts";
        t = "native: pi's own idle-warming rule;";
      }
      # (CW review M1) v4 splits at the first warming-decision line (0.7.0 running), not at the tag date.
      {
        f = "packages/token-meter/LOGS.md";
        t = "<day before DATE>";
      }
      {
        f = "docs/pi-token-economics.md";
        t = "<day before DATE>";
      }
      {
        f = "README.md";
        t = "across the release date";
      }
      {
        f = "skills/pi-token-economics-analysis/SKILL.md";
        t = "around its date";
      }
    ]
    ++ lib.concatMap (f: [
      {
        inherit f;
        t = "per provider or model";
      }
      {
        inherit f;
        t = "reminders.overrides";
        unless = ["renamed"];
      }
      {
        inherit f;
        t = "reminders.default";
        unless = ["removed"];
      }
    ]) ["README.md" "docs/pi-economics.md" "docs/pi-token-economics.md" "docs/scope.md" "packages/token-meter/LOGS.md"];
  # The Checks table of docs/pi-economics.md: its lines, and a row's first cell.
  checksTable = takeWhile (l: !lib.hasPrefix "## " l) (lib.tail (dropWhile (l: l != "## Checks") economics));
  firstCell = l: builtins.head (lib.splitString " | " l);

  failures =
    lib.optional (!builtins.pathExists "${router}/docs/outcome-log.md") "the pi-task-router input has no docs/outcome-log.md"
    ++ lib.optional (!anyLine "docs/outcome-log.md" logs) "LOGS.md does not point at the router's docs/outcome-log.md"
    ++ lib.optional (lib.any (lib.hasPrefix "| `spawn` |") logs) "LOGS.md still carries the outcome log's `spawn` row (the router owns the schema)"
    ++ lib.optional (!lib.elem "### Examples: task-router local mode" logs) "LOGS.md lost the heading of the consumer examples (logs-examples.test.ts reads it)"
    ++ lib.optional (!lib.elem "## What left" scope) "scope.md has no \"## What left\" section"
    ++ lib.optional (lib.elem "## What is leaving" scope) "scope.md still announces what \"is leaving\""
    ++ lib.optional (lib.any (lib.hasPrefix "| `actorSubagents` |") stays) "scope.md lists actorSubagents among what stays"
    ++ lib.optional (!anyLine "pi-setup" (lib.drop (lib.length stays) scope)) "scope.md does not say the actor went to pi-setup"
    ++ lib.optional (!anyLine "gemini-research-cleanup" (lib.drop (lib.length stays) scope)) "scope.md does not say the research cleanup tool moved to gemini-research-cleanup"
    ++ lib.optional (!anyLine "gdr-clean" (lib.drop (lib.length stays) scope)) "scope.md does not name the tool's command gdr-clean"
    ++ lib.optional (builtins.pathExists (root + "/docs/prompts/research-cleanup-tool.md")) "docs/prompts/research-cleanup-tool.md is still here (the specification lives in gemini-research-cleanup)"
    ++ lib.concatMap (d: lib.optional (anyLine spec d.ls) "${lib.removePrefix "/" d.f} still names the moved specification (${spec})") documents
    ++ lib.concatMap (t: lib.optional (anyLine t agents) "AGENTS.md still carries ${t}") ["router-golden" "local mode" "patches/pi-actor-subagents" "task-router/core"]
    # (redesign M5b.2) The global __piExperimentsApi_v1 and its iface checks are gone: a document names the global only
    # as removed (or as what a grep must not find), names no iface-experiments check, and lists the checks that
    # replaced them.
    ++ lib.concatMap (d: lib.optional (lib.any (l: has "__piExperimentsApi" l && !has "removed" l && !has "no `__piExperimentsApi" l) d.ls) "${lib.removePrefix "/" d.f} still describes __piExperimentsApi_v1 as present") documents
    ++ lib.concatMap (d: lib.optional (anyLine "iface-experiments-" d.ls) "${lib.removePrefix "/" d.f} still names an iface-experiments check") documents
    ++ lib.concatMap (c: lib.optional (!lib.any (lib.hasPrefix "| `${c}` |") economics) "docs/pi-economics.md has no check row for ${c}") ["internal-channel" "dependency-direction" "state-contract"]
    # (redesign M11) Pointers point, every check has its row, the redesign's prose is there, what it replaced is gone.
    ++ lib.concatMap dangling pointerDocs
    ++ lib.concatMap (c: lib.optional (!lib.any (l: lib.hasPrefix "| " l && has "`${c}`" (firstCell l)) checksTable) "docs/pi-economics.md has no row for the check ${c} in its Checks table") checkNames
    ++ lib.concatMap (d:
      map (h: "${d.f} has no heading \"${h}\"") (lib.filter (h: !lib.elem h d.ls) (d.headings or []))
      ++ map (p: "${d.f} has no heading that starts \"${p}\"") (lib.filter (p: !lib.any (lib.hasPrefix p) d.ls) (d.headingPrefixes or []))
      ++ map (t: "${d.f} does not carry the term ${t}") (lib.filter (t: !anyLine t d.ls) d.terms))
    required
    ++ lib.concatMap (r: lib.optional (lib.any (l: has r.t l && !lib.any (u: has u l) (r.unless or [])) (lines "/${r.f}")) "${r.f} still says \"${r.t}\"") replaced
    # (redesign M5b.2, review m3) Children no longer inherit through spawn events: a child runtime derives its root's arm.
    ++ lib.concatMap (t: lib.concatMap (d: lib.optional (anyLine t d.ls) "${lib.removePrefix "/" d.f} still says children ${t}") documents) ["inherit only on the spawn event" "do not inherit an arm" "spawn inheritance"];
in
  pkgs.runCommand "doc-pointers" {
    report = lib.concatStringsSep "\n" (map (f: "doc-pointers: ${f}") failures);
    passAsFile = ["report"];
  } ''
    if [ -s "$reportPath" ]; then cat "$reportPath" >&2; echo >&2; exit 1; fi
    touch $out
  ''
