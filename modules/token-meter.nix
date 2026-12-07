# The token meter (spec §2, §4): one JSONL line per provider request (tokens,
# cost, quota) under <agentDir>/meter, loaded into children too; the reports
# meter-report and pi-analyse on PATH, and LOGS.md, the manual of every log
# pi-analyse reads.
{
  config,
  lib,
  pkgs,
  ...
}: let
  pe = config.programs.piEconomics;
  cfg = pe.tokenMeter;
  sch = cfg.analyse.schedule;
  # sched SCH-4: the command of the timer; the home directory and agentDir as the bin resolves them
  agentAbs = "${config.home.homeDirectory}/${pe.agentDir}";
  argv =
    [(lib.getExe cfg.package.analyse) "--agent-dir" agentAbs "--out" "${agentAbs}/reports" "--until" "yesterday"]
    ++ lib.concatMap (r: ["--repo" r]) sch.repos
    ++ sch.extraArgs;
  # sched SCH-10, D13: sh quoting (escapeShellArgs adds no % or $), then systemd's specifier and variable expansion
  execLine = args: builtins.replaceStrings ["%" "$"] ["%%" "$$"] (lib.escapeShellArgs args);
  # sched SCH-8, D5: the elements that do not start an allowed pair, left to right (a bad pair's value is scanned on its own)
  badExtra = args:
    if args == []
    then []
    else let
      f = builtins.head args;
      rest = builtins.tail args;
      v =
        if rest == []
        then null
        else builtins.head rest;
      ok = v != null && ((f == "--since" && builtins.match "[0-9]{4}-[0-9]{2}-[0-9]{2}" v != null) || (f == "--repo" && lib.hasPrefix "/" v));
    in
      if ok
      then badExtra (builtins.tail rest)
      else [f] ++ badExtra rest;
  # sched SCH-9: a short option value (systemd would unescape a backslash)
  unescapable = v: lib.hasInfix "\\" v || lib.hasInfix "\n" v;
  # settings.json: `settings`, `plans` without unset rates, and `currency.rates`.
  plan = p: {inherit (p) billing windows;} // lib.optionalAttrs (p.rate != null) {inherit (p) rate;};
  file =
    cfg.settings
    // lib.optionalAttrs (cfg.plans != {}) {plans = lib.mapAttrs (_: plan) cfg.plans;}
    // lib.optionalAttrs (cfg.currencyRates != {}) {currency.rates = cfg.currencyRates;};
in {
  options.programs.piEconomics.tokenMeter = {
    enable = lib.mkEnableOption "the pi token-meter extension (per-request token, cost and quota log) and its reports";

    package = lib.mkOption {
      type = lib.types.package;
      default = pkgs.callPackage ../packages/token-meter/package.nix {};
      defaultText = lib.literalExpression "pkgs.callPackage <pi-economics>/packages/token-meter/package.nix { }";
      description = ''
        The extension (package.json, index.ts, core/, LOGS.md); its tests run
        when it builds. `passthru.report` and `passthru.analyse` are the
        commands put on PATH (`meter-report`, `pi-analyse`).
      '';
    };

    settings = lib.mkOption {
      type = lib.types.attrsOf (pkgs.formats.json {}).type;
      default = {};
      example = {dir = "meter";};
      description = ''
        Written to `<agentDir>/token-meter/settings.json` when non-empty.
        Every key has a default in the package's core/settings.ts (`enabled`,
        `dir`, `rawRatelimit`), so `{}` writes no file.
      '';
    };

    # (M3a, design §9.2) The meter's input for `billing` on every line; the
    # analysis reads windows and the local rate from the same file.
    plans = lib.mkOption {
      type = lib.types.attrsOf (lib.types.submodule {
        options = {
          billing = lib.mkOption {
            type = lib.types.enum ["subscription" "api" "free" "local"];
            description = "Billing class of the provider's requests.";
          };
          windows = lib.mkOption {
            type = lib.types.listOf (lib.types.enum ["5h" "7d"]);
            default = [];
            description = "Quota windows of a subscription.";
          };
          rate = lib.mkOption {
            type = lib.types.nullOr (lib.types.submodule {
              options = {
                amount = lib.mkOption {type = lib.types.numbers.nonnegative;};
                currency = lib.mkOption {type = lib.types.strMatching "[A-Z]{3}";};
                per = lib.mkOption {
                  type = lib.types.enum ["hour"];
                  default = "hour";
                };
              };
            });
            default = null;
            description = "Price of a local provider's active (serving) time; only with `billing = \"local\"`.";
          };
        };
      });
      default = {};
      example = {
        anthropic = {
          billing = "subscription";
          windows = ["5h" "7d"];
        };
        llama = {
          billing = "local";
          rate = {
            amount = 0.25;
            currency = "EUR";
          };
        };
      };
      description = ''
        Billing class, quota windows and local rate per provider name;
        unknown providers count as "api". Written to the key `plans` of
        `<agentDir>/token-meter/settings.json` when non-empty (it replaces a
        `plans` key in `settings`).
      '';
    };

    currencyRates = lib.mkOption {
      type = lib.types.attrsOf lib.types.numbers.positive;
      default = {};
      example = {"USD/EUR" = 0.92;};
      description = ''
        Conversion rates between the currencies of the analysis (design §9.3):
        the key `"FROM/TO"` (three capitals each) says how many TO one FROM
        is; the inverse is used when only the opposite key is given (when both
        are, the direct one, and a pair that disagrees by more than 1 % is
        warned about once). The
        Budget section sums costs across currencies (the API-eq cash dollars,
        each local rate's currency) only with a rate between them, and
        otherwise keeps separate columns. Written to `currency.rates` of
        `<agentDir>/token-meter/settings.json`.
      '';
    };

    # sched SCH-1, D1: the schedule of pi-analyse (the token meter's command). Off by default; Linux only (SCH-6).
    analyse.schedule = {
      enable = lib.mkEnableOption "a scheduled pi-analyse run: a systemd user timer writes a report up to yesterday (UTC) to <agentDir>/reports. A user timer runs only while the user manager runs (you are logged in, or `loginctl enable-linger`); a missed run follows at its next start (Persistent)";

      onCalendar = lib.mkOption {
        type = lib.types.nonEmptyStr;
        default = "Mon 06:00 UTC";
        example = "daily";
        description = ''
          systemd OnCalendar of the run. Without a time zone it is local time,
          while `--until yesterday` is a UTC day: say the zone (the default
          does). `Persistent`: a missed run runs at the user manager's next start.
        '';
      };

      repos = lib.mkOption {
        type = lib.types.listOf lib.types.str;
        default = [];
        example = ["/home/u/src/r"];
        description = ''
          Absolute paths of git checkouts, each passed as `--repo` (the
          settings' `repos` apply too). No backslash or newline.
        '';
      };

      extraArgs = lib.mkOption {
        type = lib.types.listOf lib.types.str;
        default = [];
        example = ["--since" "2026-11-01"];
        description = ''
          Appended to the command. Only the pairs `--since YYYY-MM-DD` and
          `--repo /absolute/path`; the schedule sets `--agent-dir`, `--out`
          and `--until` itself. No backslash or newline.
        '';
      };
    };
  };

  config = lib.mkMerge [
    (lib.mkIf cfg.enable {
      # (M3.3) Loaded into children too: their requests are what the meter is for.
      programs.piEconomics.extensions.token-meter = {
        path = "${cfg.package}";
        # The source, not the package: probing a build output would be
        # import-from-derivation.
        checkPath = ../packages/token-meter/index.ts;
        forChildren = true;
        description = "Appends one JSONL line per provider request (tokens, cost, quota headers, retries) to <agentDir>/meter/YYYY-MM.jsonl; no prompt or response text.";
      };

      # (M3a) A rate prices a local provider's active time (design §9.3).
      assertions = let
        bad = lib.attrNames (lib.filterAttrs (_: p: p.rate != null && p.billing != "local") cfg.plans);
      in
        [
          {
            assertion = bad == [];
            message = "pi-economics: tokenMeter.plans: a rate is set but billing is not \"local\" for ${lib.concatStringsSep ", " bad}";
          }
        ]
        # (M8) A key is two ISO-style codes; the key is short, so a regex is fine.
        ++ map (k: {
          assertion = builtins.match "[A-Z]{3}/[A-Z]{3}" k != null;
          message = "pi-economics: tokenMeter.currencyRates key ${k} is not \"XXX/YYY\"";
        }) (lib.attrNames cfg.currencyRates);

      # (M3.4)
      home.packages = [cfg.package.report cfg.package.analyse];
      home.file."${pe.agentDir}/LOGS.md".source = "${cfg.package}/LOGS.md";

      # (M3.5) Literal text (spec §4): checks read it with builtins.fromJSON.
      home.file."${pe.agentDir}/token-meter/settings.json" =
        lib.mkIf (file != {}) {text = builtins.toJSON file;};
    })
    # sched SCH-2, SCH-3: the service runs the command once; the timer starts it (no Install on the service).
    (lib.mkIf sch.enable {
      assertions =
        [
          {
            assertion = cfg.enable;
            message = "pi-economics: tokenMeter.analyse.schedule.enable needs tokenMeter.enable";
          }
          {
            assertion = config.systemd.user.enable;
            message = "pi-economics: tokenMeter.analyse.schedule needs systemd user units (systemd.user.enable, Linux); run pi-analyse by hand elsewhere";
          }
        ]
        ++ map (r: {
          assertion = lib.hasPrefix "/" r;
          message = "pi-economics: tokenMeter.analyse.schedule.repos entry ${r} is not an absolute path";
        })
        sch.repos
        ++ map (a: {
          assertion = false;
          message = "pi-economics: tokenMeter.analyse.schedule.extraArgs: ${a} is not allowed (allowed: --since YYYY-MM-DD, --repo /absolute/path; the schedule sets --agent-dir, --out and --until)";
        }) (badExtra sch.extraArgs)
        ++ map (v: {
          assertion = !unescapable v;
          message = "pi-economics: tokenMeter.analyse.schedule: ${v} holds a backslash or newline (systemd would unescape it)";
        }) (sch.repos ++ sch.extraArgs);
      systemd.user = lib.mkIf cfg.enable {
        services.pi-analyse = {
          Unit.Description = "pi-analyse: the scheduled report of pi's token economics, up to yesterday (UTC)";
          Service = {
            Type = "oneshot";
            ExecStart = [(execLine argv)];
          };
        };
        timers.pi-analyse = {
          Unit.Description = "Scheduled pi-analyse (pi-economics)";
          Timer = {
            OnCalendar = sch.onCalendar;
            Persistent = true;
          };
          Install.WantedBy = ["timers.target"];
        };
      };
    })
  ];
}
