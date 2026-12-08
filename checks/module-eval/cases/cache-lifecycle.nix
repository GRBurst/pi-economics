# Cases for modules/cache-lifecycle.nix (spec §4, §4.1, §5.1, §5.4).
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
  today = import ../../pi-settings-migrate/today-ops.nix;
  # dir: agentDir; cl: cacheLifecycle options, null = not enabled; more: other
  # programs.piEconomics options.
  eval = dir: cl: more:
    hm.eval {
      programs.piEconomics =
        {agentDir = dir;}
        // lib.optionalAttrs (cl != null) {cacheLifecycle = {enable = true;} // cl;}
        // more;
    };
  sorted = lib.sort lib.lessThan;
  targets = cfg: map (f: f.target) (lib.attrValues cfg.home.file);
  fileAt = target: cfg: lib.findFirst (f: f.target == target) null (lib.attrValues cfg.home.file);
  bare = hm.evalBare {};
  # The actor in the registry, as pi-setup's bridge puts it there.
  withActor = {extensions.actor-subagents = import ../fixtures/actor-entry.nix;};
  warning = "pi-economics: cacheLifecycle without actor-subagents in the registry (pi-setup's programs.pi.actorSubagents) loses warming while a session waits on its children (the warm policy reads __subagentsApi_v1)";
in {
  # (M4.9) Off by default: no registry entry, no file, no op.
  cache-lifecycle-off = let
    c = eval ".pi/agent" null {};
  in
    holds "no registry entry" (!(pe c).extensions ? cache-lifecycle)
    ++ eq "home.file targets" (targets c) (targets bare)
    ++ eq "piSettings ops" (pe c).piSettings.ops {};

  # (M4.9) On, with the actor in the registry (no warning): the registry entry, loaded
  # into children, its link following agentDir; the existence probe reads the
  # source, so evaluation builds nothing.
  cache-lifecycle-defaults = lib.concatMap (dir: let
    c = eval dir {} withActor;
    e = (pe c).extensions.cache-lifecycle;
  in
    eq "registry entry (${dir})" {inherit (e) path input forChildren;} {
      path = "${(pe c).cacheLifecycle.package}";
      input = null;
      forChildren = true;
    }
    ++ holds "checkPath is the source's index.ts (${dir})" (lib.hasSuffix "/packages/cache-lifecycle/index.ts" (toString e.checkPath))
    ++ eq "derivations behind checkPath (${dir})"
    (lib.filter (v: v ? outputs) (lib.attrValues (builtins.getContext (toString e.checkPath)))) []
    ++ holds "link target (${dir})" (lib.elem "${dir}/pi-economics/extensions/cache-lifecycle" (targets c))
    ++ eq "failed assertions (${dir})" (failed "" c) []
    ++ eq "warnings (${dir})" c.warnings bare.warnings)
  dirs;

  # (M4.9) The package is the flake's, under the name the host's
  # checks/pi-extensions.nix:147 matches in the link target.
  cache-lifecycle-package = let
    cl = (pe (eval ".pi/agent" {} {})).cacheLifecycle;
  in
    eq "drvPath" cl.package.drvPath self.packages.x86_64-linux.cache-lifecycle.drvPath
    ++ eq "name" cl.package.name "pi-cache-lifecycle-${version}";

  # (M4.9) Files: the link only; no settings file while settings = {}.
  cache-lifecycle-files = lib.concatMap (dir:
    eq "home.file targets (${dir})" (sorted (targets (eval dir {} {})))
    (sorted (targets bare ++ ["${dir}/pi-economics/extensions/cache-lifecycle"])))
  dirs;

  # (M4.10) settings: written as given under agentDir (the host's check value,
  # checks/pi-extensions.nix:260).
  cache-lifecycle-settings = lib.concatMap (dir: let
    s = {
      maskOnCold = "tools";
      childCacheTtl = "1h";
    };
    f = fileAt "${dir}/cache-lifecycle/settings.json" (eval dir {settings = s;} {});
  in
    eq "settings file (${dir})" (
      if f == null
      then null
      else builtins.fromJSON f.text
    )
    s)
  dirs;

  # (ctt) The option text names every key of core/settings.ts (they are freeform JSON: no typed option).
  cache-lifecycle-settings-description = let
    description = (hm.options {}).programs.piEconomics.cacheLifecycle.settings.description;
  in
    holds "the settings description names every key"
    (lib.all (k: lib.hasInfix k description) ["warmPolicy" "mainCacheTtl" "childCacheTtl" "maskOnCold" "protectedTailTokens" "identityShim"]);

  # (M4.11) The op is today's (checks/pi-settings-migrate/today-ops.nix): with
  # today's other ops the program is the one pi-settings-migrate compares with
  # the legacy script's `idle` run. Rendered only while piSettings.enable; the
  # option's description states the standalone caveat (spec §4.1).
  cache-lifecycle-pisettings = let
    c = eval ".pi/agent" {} {};
    withToday = eval ".pi/agent" {} {piSettings.ops = today.withoutWarming;};
    # The registry entry's load-order op (M6) besides today's.
    todays = hm.eval {programs.piEconomics.piSettings.ops = today.withWarming // {inherit ((pe withToday).piSettings.ops) loadOrder;};};
    disabled = eval ".pi/agent" {} {piSettings.enable = false;};
    description = (hm.options {}).programs.piEconomics.cacheLifecycle.enable.description;
  in
    eq "ops" (removeAttrs (pe c).piSettings.ops ["loadOrder"]) {inherit (today.withWarming) cacheLifecycle;}
    ++ eq "program with today's other ops" (pe withToday).piSettings.program (pe todays).piSettings.program
    ++ holds "activation entry piSettingsMigrate" (c.home.activation ? piSettingsMigrate)
    ++ holds "no entry while piSettings.enable = false" (!(disabled.home.activation ? piSettingsMigrate))
    ++ holds "the description states the standalone caveat"
    (lib.all (w: lib.hasInfix w description) ["cacheWarming" "settings.json" "piSettings.enable"]);

  # (M4.12) Alone, without the actor: one warning, no assertion.
  cache-lifecycle-warning = let
    c = eval ".pi/agent" {} {};
  in
    eq "new warnings" (lib.subtractLists bare.warnings c.warnings) [warning]
    ++ eq "failed assertions" (failed "" c) [];
}
