# Cases for modules/token-meter.nix (spec §4, §4.1, §5.1).
{
  lib,
  hm,
  self,
  expect,
  version,
}: let
  inherit (expect) eq holds failed;
  pe = cfg: cfg.programs.piEconomics;
  dirs = [".pi/agent" "custom/agent"];
  # dir: agentDir; tm: tokenMeter options, null = not enabled.
  eval = dir: tm:
    hm.eval {
      programs.piEconomics =
        {agentDir = dir;}
        // lib.optionalAttrs (tm != null) {tokenMeter = {enable = true;} // tm;};
    };
  targets = cfg: map (f: f.target) (lib.attrValues cfg.home.file);
  fileAt = target: cfg: lib.findFirst (f: f.target == target) null (lib.attrValues cfg.home.file);
  packages = cfg: map toString cfg.home.packages;
  bare = hm.evalBare {};
  units = cfg: lib.attrNames cfg.systemd.user.services ++ lib.attrNames cfg.systemd.user.timers;
in {
  # (M3.3) Off by default: no registry entry, no file, no package.
  token-meter-off = let
    c = eval ".pi/agent" null;
  in
    holds "no registry entry" (!(pe c).extensions ? token-meter)
    ++ eq "home.file targets" (targets c) (targets bare)
    ++ eq "home.packages" (packages c) (packages bare);

  # (M3.3) On: the registry entry, loaded into children, its link following
  # agentDir; the existence probe reads the source, so evaluation builds nothing.
  token-meter-defaults = lib.concatMap (dir: let
    c = eval dir {};
    t = (pe c).tokenMeter;
    e = (pe c).extensions.token-meter;
  in
    eq "registry entry (${dir})" {inherit (e) path input forChildren;} {
      path = "${t.package}";
      input = null;
      forChildren = true;
    }
    ++ holds "checkPath is the source's index.ts (${dir})" (lib.hasSuffix "/packages/token-meter/index.ts" (toString e.checkPath))
    ++ eq "derivations behind checkPath (${dir})"
    (lib.filter (v: v ? outputs) (lib.attrValues (builtins.getContext (toString e.checkPath)))) []
    ++ holds "link target (${dir})" (lib.elem "${dir}/pi-economics/extensions/token-meter" (targets c))
    ++ eq "failed assertions (${dir})" (failed "" c) []
    ++ eq "warnings (${dir})" c.warnings bare.warnings)
  dirs;

  # (M3.3) The package is the flake's, under the name the host's
  # checks/pi-extensions.nix:141 matches in the link target.
  token-meter-package = let
    t = (pe (eval ".pi/agent" {})).tokenMeter;
  in
    eq "drvPath" t.package.drvPath self.packages.x86_64-linux.token-meter.drvPath
    ++ eq "name" t.package.name "pi-token-meter-${version}";

  # (M3.4) Files and commands: the link and LOGS.md under agentDir, the two
  # reports on PATH, no settings file while settings = {}.
  token-meter-files = lib.concatMap (dir: let
    c = eval dir {};
    t = (pe c).tokenMeter;
    logs = fileAt "${dir}/LOGS.md" c;
  in
    eq "home.file targets (${dir})" (lib.sort lib.lessThan (targets c))
    (lib.sort lib.lessThan (targets bare ++ ["${dir}/pi-economics/extensions/token-meter" "${dir}/LOGS.md"]))
    ++ eq "LOGS.md source (${dir})" (
      if logs == null
      then null
      else toString logs.source
    ) "${t.package}/LOGS.md"
    ++ eq "home.packages (${dir})" (lib.subtractLists (packages bare) (packages c)) (map toString [t.package.report t.package.analyse])
    ++ eq "commands (${dir})" (map (p: p.meta.mainProgram) [t.package.report t.package.analyse]) ["meter-report" "pi-analyse"])
  dirs;

  # (M3.5) settings: written as given, under agentDir, only when non-empty.
  token-meter-settings = lib.concatMap (dir: let
    s = {
      dir = "m";
      rawRatelimit = false;
    };
    f = fileAt "${dir}/token-meter/settings.json" (eval dir {settings = s;});
  in
    eq "settings file (${dir})" (
      if f == null
      then null
      else builtins.fromJSON f.text
    )
    s)
  dirs;

  # (M3a T3a.1) plans: rendered into settings.json next to `settings`, `rate`
  # only when set, `per` defaulted; no plans and no settings write no file.
  token-meter-plans = let
    plans = {
      p-sub = {
        billing = "subscription";
        windows = ["5h" "7d"];
      };
      p-local = {
        billing = "local";
        rate = {
          amount = 0.25;
          currency = "EUR";
        };
      };
      p-free.billing = "free";
    };
    json = tm: let
      f = fileAt ".pi/agent/token-meter/settings.json" (eval ".pi/agent" tm);
    in
      if f == null
      then null
      else builtins.fromJSON f.text;
  in
    eq "plans only" (json {inherit plans;}) {
      plans = {
        p-sub = {
          billing = "subscription";
          windows = ["5h" "7d"];
        };
        p-local = {
          billing = "local";
          windows = [];
          rate = {
            amount = 0.25;
            currency = "EUR";
            per = "hour";
          };
        };
        p-free = {
          billing = "free";
          windows = [];
        };
      };
    }
    ++ eq "plans next to settings" (json {
      plans.p-free.billing = "free";
      settings.dir = "m";
    }) {
      dir = "m";
      plans.p-free = {
        billing = "free";
        windows = [];
      };
    }
    ++ eq "no plans, no settings: no file" (json {}) null
    ++ eq "failed assertions" (failed "" (eval ".pi/agent" {inherit plans;})) [];

  # (M3a T3a.2) A rate prices a local provider's active time: on any other
  # billing class it is an error naming every such provider; local with a rate holds.
  token-meter-plans-rate = let
    rate = {
      amount = 1;
      currency = "USD";
    };
    msg = names: "pi-economics: tokenMeter.plans: a rate is set but billing is not \"local\" for ${lib.concatStringsSep ", " names}";
    bad = plans: failed "pi-economics:" (eval ".pi/agent" {inherit plans;});
  in
    eq "api with a rate" (bad {
      p-api = {
        billing = "api";
        inherit rate;
      };
    }) [(msg ["p-api"])]
    ++ eq "subscription with a rate, local fine" (bad {
      p-sub = {
        billing = "subscription";
        inherit rate;
      };
      p-local = {
        billing = "local";
        inherit rate;
      };
    }) [(msg ["p-sub"])]
    ++ eq "two providers with a rate, both named" (bad {
      p-api = {
        billing = "api";
        inherit rate;
      };
      p-sub = {
        billing = "subscription";
        inherit rate;
      };
    }) [(msg ["p-api" "p-sub"])]
    ++ eq "local with a rate" (bad {
      p-local = {
        billing = "local";
        inherit rate;
      };
    }) [];

  # (M8 T8.6) currencyRates: rendered as settings.json `currency.rates` next to
  # the other keys; a key that is not "XXX/YYY" is an error naming it (each bad
  # key its own message); none set: no `currency` key.
  token-meter-currency-rates = let
    json = tm: let
      f = fileAt ".pi/agent/token-meter/settings.json" (eval ".pi/agent" tm);
    in
      if f == null
      then null
      else builtins.fromJSON f.text;
    msg = k: "pi-economics: tokenMeter.currencyRates key ${k} is not \"XXX/YYY\"";
    bad = rates: failed "pi-economics:" (eval ".pi/agent" {currencyRates = rates;});
  in
    eq "rates only" (json {currencyRates."USD/EUR" = 0.92;}) {currency.rates."USD/EUR" = 0.92;}
    ++ eq "next to plans" (json {
      currencyRates."USD/EUR" = 0.5;
      plans.p-free.billing = "free";
    }) {
      currency.rates."USD/EUR" = 0.5;
      plans.p-free = {
        billing = "free";
        windows = [];
      };
    }
    ++ eq "none: no file" (json {}) null
    ++ eq "a good key holds" (bad {"USD/EUR" = 0.92;}) []
    ++ eq "lowercase key" (bad {"usd/eur" = 1;}) [(msg "usd/eur")]
    ++ eq "no slash, long code and two bad keys" (bad {
      USDEUR = 1;
      "USD/EURO" = 1;
      "GBP/USD" = 1.2;
    }) [(msg "USD/EURO") (msg "USDEUR")]
    ++ eq "a rate of zero is rejected by the type" (builtins.tryEval (pe (eval ".pi/agent" {currencyRates."USD/EUR" = 0;})).tokenMeter.currencyRates."USD/EUR").success false;

  # (M3.6) With the actor in the registry, children load the meter: the list
  # pi-setup's bridge writes into actor-subagents/settings.json (host
  # pi-extensions.nix:389-390) names it; the file is pi-setup's
  # (router-extraction design §7.2).
  token-meter-children = let
    c = hm.eval {
      programs.piEconomics = {
        tokenMeter.enable = true;
        extensions.actor-subagents = import ../fixtures/actor-entry.nix;
      };
    };
  in
    eq "childExtensions" (pe c).childExtensions ["/home/u/.pi/agent/pi-economics/extensions/token-meter"]
    ++ eq "no actor-subagents/settings.json here" (fileAt ".pi/agent/actor-subagents/settings.json" c) null;

  # sched SCH-1: the schedule options, off by default; no unit beyond the bare evaluation's.
  analyse-schedule-off = let
    c = eval ".pi/agent" {};
    s = (pe c).tokenMeter.analyse.schedule;
  in
    eq "schedule defaults" {inherit (s) enable onCalendar repos extraArgs;} {
      enable = false;
      onCalendar = "Mon 06:00 UTC";
      repos = [];
      extraArgs = [];
    }
    ++ eq "units (off)" (units c) (units bare);

  # sched SCH-2..4: the user service and timer, the argv (dirs follow agentDir; the custom onCalendar).
  analyse-schedule-units = let
    sched = dir: s: eval dir {analyse.schedule = {enable = true;} // s;};
    argvOf = c: dir: let
      t = (pe c).tokenMeter;
      a = "/home/u/${dir}";
    in [(lib.getExe t.package.analyse) "--agent-dir" a "--out" "${a}/reports" "--until" "yesterday"];
  in
    lib.concatMap (dir: let
      c = sched dir {};
      s = c.systemd.user.services.pi-analyse;
      t = c.systemd.user.timers.pi-analyse;
    in
      eq "ExecStart (${dir})" s.Service.ExecStart [(lib.escapeShellArgs (argvOf c dir))]
      ++ eq "Type (${dir})" s.Service.Type "oneshot"
      ++ eq "timer (${dir})" {
        inherit (t.Timer) OnCalendar Persistent;
        inherit (t.Install) WantedBy;
      } {
        OnCalendar = "Mon 06:00 UTC";
        Persistent = true;
        WantedBy = ["timers.target"];
      }
      ++ eq "units (${dir})" (units c) (units bare ++ ["pi-analyse" "pi-analyse"])
      ++ eq "no Install on the service (${dir}): only the timer starts it (review m2)" (s ? Install) false
      ++ eq "failed assertions (${dir})" (failed "" c) [])
    dirs
    ++ eq "custom onCalendar" (sched ".pi/agent" {onCalendar = "daily";}).systemd.user.timers.pi-analyse.Timer.OnCalendar "daily";

  # sched SCH-4: repos as --repo pairs, then extraArgs, after the managed arguments.
  analyse-schedule-args = let
    c = eval ".pi/agent" {
      analyse.schedule = {
        enable = true;
        repos = ["/home/u/src/a" "/home/u/src/b"];
        extraArgs = ["--since" "2026-11-01"];
      };
    };
    a = "/home/u/.pi/agent";
    t = (pe c).tokenMeter;
  in
    eq "ExecStart (repos, extraArgs)" c.systemd.user.services.pi-analyse.Service.ExecStart [
      (lib.escapeShellArgs ([(lib.getExe t.package.analyse) "--agent-dir" a "--out" "${a}/reports" "--until" "yesterday"]
          ++ ["--repo" "/home/u/src/a" "--repo" "/home/u/src/b" "--since" "2026-11-01"]))
    ];

  # sched SCH-5..9: the assertions, each with its negative case (failed "pi-economics:" lists the messages, sorted).
  analyse-schedule-needs-meter = let
    c = hm.eval {programs.piEconomics.tokenMeter.analyse.schedule.enable = true;};
    msg = "pi-economics: tokenMeter.analyse.schedule.enable needs tokenMeter.enable";
  in
    eq "failed (no meter)" (failed "pi-economics:" c) [msg]
    ++ eq "no unit without the meter" (units c) (units bare);

  analyse-schedule-needs-systemd = let
    c = hm.eval {
      programs.piEconomics = {
        agentDir = ".pi/agent";
        tokenMeter = {
          enable = true;
          analyse.schedule.enable = true;
        };
      };
      systemd.user.enable = false;
    };
  in
    eq "failed (no systemd user units)" (failed "pi-economics:" c) [
      "pi-economics: tokenMeter.analyse.schedule needs systemd user units (systemd.user.enable, Linux); run pi-analyse by hand elsewhere"
    ];

  analyse-schedule-repos-absolute = let
    bad = repos:
      failed "pi-economics:" (eval ".pi/agent" {
        analyse.schedule = {
          enable = true;
          inherit repos;
        };
      });
    msg = r: "pi-economics: tokenMeter.analyse.schedule.repos entry ${r} is not an absolute path";
  in
    eq "relative entries, one message each" (bad ["rel/x" "/home/u/src/r" "y"]) (lib.sort lib.lessThan (map msg ["rel/x" "y"]))
    ++ eq "absolute entries: none" (bad ["/home/u/src/r"]) [];

  analyse-schedule-extra-args = let
    bad = extraArgs:
      failed "pi-economics:" (eval ".pi/agent" {
        analyse.schedule = {
          enable = true;
          inherit extraArgs;
        };
      });
    msg = a: "pi-economics: tokenMeter.analyse.schedule.extraArgs: ${a} is not allowed (allowed: --since YYYY-MM-DD, --repo /absolute/path; the schedule sets --agent-dir, --out and --until)";
  in
    eq "not allowed: a flag, a repo that is relative, a date in the wrong shape" (bad ["--apply" "--since" "2026-11-01" "--foo" "--repo" "rel" "--since" "11/01"])
    (lib.sort lib.lessThan (map msg ["--apply" "--foo" "--repo" "rel" "--since" "11/01"]))
    ++ eq "the allowed pairs: none" (bad ["--since" "2026-11-01" "--repo" "/home/u/src/c"]) [];

  analyse-schedule-unescapable = let
    c = eval ".pi/agent" {
      analyse.schedule = {
        enable = true;
        repos = ["/home/u/a\\b"];
        extraArgs = ["--repo" "/home/u/c\nd"];
      };
    };
    msg = v: "pi-economics: tokenMeter.analyse.schedule: ${v} holds a backslash or newline (systemd would unescape it)";
  in
    eq "a backslash in repos, a newline in extraArgs" (failed "pi-economics:" c) (lib.sort lib.lessThan (map msg ["/home/u/a\\b" "/home/u/c\nd"]))
    ++ eq "clean values: none" (failed "pi-economics:" (eval ".pi/agent" {
      analyse.schedule = {
        enable = true;
        repos = ["/home/u/src/r"];
      };
    })) [];

  # sched SCH-10: ExecStart is escaped for systemd (% and $ doubled), after the sh quoting.
  analyse-schedule-escape = let
    c = eval ".pi/agent" {
      analyse.schedule = {
        enable = true;
        repos = ["/home/u/src/a%b" "/home/u/src/c$d"];
      };
    };
    e = lib.head c.systemd.user.services.pi-analyse.Service.ExecStart;
  in
    holds "ExecStart ends with the systemd-escaped repos" (lib.hasSuffix " --repo /home/u/src/a%%b --repo '/home/u/src/c$$d'" e)
    ++ eq "failed (escape)" (failed "pi-economics:" c) [];
}
