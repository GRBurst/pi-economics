# Cases for modules/analysis-skill.nix (spec §4, §4.1).
{
  lib,
  hm,
  self,
  expect,
}: let
  inherit (expect) eq holds failed;
  pe = cfg: cfg.programs.piEconomics;
  dirs = [".pi/agent" "custom/agent"];
  source = builtins.readFile (self + "/skills/pi-token-economics-analysis/SKILL.md");
  # An infix test without a regex (the skill text is long: lib.hasInfix would be a backtracking match over all of it).
  contains = needle: hay: builtins.replaceStrings [needle] [""] hay != hay;
  # dir: agentDir; meter: whether tokenMeter is enabled too.
  eval = dir: meter:
    hm.eval {
      programs.piEconomics = {
        agentDir = dir;
        analysisSkill.enable = true;
        tokenMeter.enable = meter;
      };
    };
  targets = cfg: map (f: f.target) (lib.attrValues cfg.home.file);
  bare = hm.evalBare {};
  message = "pi-economics: analysisSkill requires tokenMeter (the skill runs pi-analyse and reads LOGS.md, which tokenMeter installs)";
in {
  # (M3.7) Off by default: no path, nothing rendered.
  analysis-skill-off = let
    c = hm.eval {};
  in
    eq "path" (pe c).analysisSkill.path null
    ++ eq "home.file targets" (targets c) (targets bare);

  # (M3.7) The text names the agent dir: every ~/.pi/agent becomes
  # ~/<agentDir>, and nothing else changes.
  analysis-skill-text = lib.concatMap (dir: let
    a = (pe (eval dir true)).analysisSkill;
  in
    holds "names ~/${dir}/LOGS.md" (contains "~/${dir}/LOGS.md" a.text)
    ++ holds "no other agent dir (${dir})" (dir == ".pi/agent" || !contains ".pi/agent" a.text)
    ++ eq "the rest unchanged (${dir})" (builtins.replaceStrings ["~/${dir}"] ["~/.pi/agent"] a.text) source
    ++ holds "frontmatter name (${dir})" (lib.elem "name: pi-token-economics-analysis" (lib.splitString "\n" a.text))
    ++ eq "path (${dir})" a.path "${a.package}"
    ++ eq "no file of its own (${dir})" (lib.sort lib.lessThan (targets (eval dir true)))
    (lib.sort lib.lessThan (targets (hm.eval {
      programs.piEconomics = {
        agentDir = dir;
        tokenMeter.enable = true;
      };
    }))))
  dirs;

  # (M3.7) With the default agentDir the text is the source, byte for byte.
  analysis-skill-today = eq "text" (pe (eval ".pi/agent" true)).analysisSkill.text source;

  # (M3.8) The hard dependency (spec §4.1).
  analysis-skill-requires-meter =
    eq "without tokenMeter" (failed "pi-economics:" (eval ".pi/agent" false)) [message]
    ++ eq "with tokenMeter" (failed "" (eval ".pi/agent" true)) [];

  # (M3.9) The skill names what tokenMeter installs: the analysis command and
  # <agentDir>/LOGS.md (host checks/pi-log-contract, part 2).
  analysis-skill-contract = lib.concatMap (dir: let
    c = eval dir true;
    command = (pe c).tokenMeter.package.analyse.meta.mainProgram;
    text = (pe c).analysisSkill.text;
  in
    holds "${command} on PATH (${dir})" (lib.elem command (map lib.getName c.home.packages))
    ++ holds "the skill runs ${command} (${dir})" (contains "${command} " text)
    ++ holds "${dir}/LOGS.md installed (${dir})" (c.home.file ? "${dir}/LOGS.md")
    ++ holds "the skill reads ~/${dir}/LOGS.md (${dir})" (contains "~/${dir}/LOGS.md" text))
  dirs;

  # (M3b, M4) The skill explains every section of the report (Budget, Fleet, Cache, Levers, Experiments, Router, ...), and every cache-miss cause.
  analysis-skill-sections =
    lib.concatMap (s: holds "the skill explains ${s}" (builtins.replaceStrings [s] [""] source != source))
    ["- **Budget**" "- **Fleet**" "**Cache** (" "- **Levers**" "- **Experiments**" "- **Router**" "- **Guards**" "- **Data quality**" "(ttl, fold, model, prefix, other)"];

  # (redesign M11) The skill reads the report as the redesign shapes it: budget first, one unit per number and no sum across
  # currencies, "not measurable" never read as 0, the experiments per stratum with the intention-to-treat table as the
  # randomized comparison and per-protocol as a self-selected one, a refusal rate to distrust, and where the quota waiter's
  # waits are (QW5: the Budget's "Quota waits" table), and how to read the warming decisions (CW: the Cache's "Warming by
  # state" with the return hazard and the resume bands after 1 h idle stops), and (PE-3) the local-first events router 0.5.0
  # writes, counted in Router quality, with the router's quota lines kept apart from the quota waiter's.
  analysis-skill-redesign = let
    has = s: contains s source;
  in
    lib.concatMap (s: holds "the skill carries ${s}" (has s))
    [
      "## Units"
      "Read the **Budget** first"
      "API-eq $"
      "cash $"
      "est. points"
      "quota %"
      "never add"
      "not measurable"
      "not observable"
      "never 0"
      "machine hours"
      "queue share"
      "per **stratum**"
      "never pooled"
      "Intention-to-treat"
      "Per-protocol"
      "self-selected"
      "Refusal rate"
      "Sensitivity"
      "quota waiter"
      "### Quota waits"
      "### Warming by state"
      "return hazard"
      "resume bands"
      # (PE-3 T24) the Local-first events of Router quality, read as counts, and the router's quota lines apart from the meter's.
      "### Local-first events"
      "router's `quota` lines"
      # (PE-3 T21c) E0 v2 per task chain: its section, read by the gate line and the allocation flag first.
      "### E0b (triggered task chains)"
    ]
    ++ lib.concatMap (s: holds "the skill no longer says ${s}" (!has s))
    [
      "lose their arm"
      "v4 = 3 factors"
      "Prefer $ figures"
      "Quota waits are not measured yet"
    ];
}
