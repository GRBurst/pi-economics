# The pi package manifest (spec D1, §4.1). The root `package.json`, what a pi
# user without Nix installs, is the output of this flake's module evaluated
# for one fixture, F_P, through the checks' Home Manager evaluation (user
# `u`); only `nix run .#render` writes it into the checkout, and the check
# `render-package` compares the committed file with `tree`.
#
# The manifest maps registry names, never store paths (no
# import-from-derivation): an own component `<n>` is `./packages/<n>/index.ts`,
# the prerequisites (the upstream extensions, which the user installs) are
# skipped, and any other entry is an evaluation error, so no extension is
# Nix-only by accident.
#
# It also writes token-meter's `core/router-lists.json` (task-router plan
# §15.2, PE-1): the lists the router exports (`router-lists.ts`), which
# token-meter's contract reads as data, since the package ships without the
# router; `render-package` compares that file too.
{
  lib,
  pkgs,
  home-manager,
  homeModule,
  # The pi-task-router input's package directory (packages/task-router).
  router,
}: let
  hm = import ../checks/lib/hm-eval.nix {inherit lib pkgs home-manager homeModule;};

  # Spec §7 Q6: one constant; the tag is `v` + version.
  version = "0.13.0";

  # F_P: every component on but bench (Nix-only, spec D10), the upstream
  # extension included, so the registry is the whole set the flake knows.
  # actor-subagents is pi-setup's (router-extraction design §7.3): never here.
  fp = hm.eval {
    programs.piEconomics = {
      tokenMeter.enable = true;
      analysisSkill.enable = true;
      cacheLifecycle.enable = true;
      experiments.enable = true;
      infiniteContext.enable = true;
    };
  };
  pe = fp.programs.piEconomics;

  # `rawModule` skips Home Manager's assertion check: the render does it.
  failed = map (a: a.message) (lib.filter (a: !a.assertion) fp.assertions);

  # Spec D2: installed by the user, never shipped (the upstream extensions).
  prereq = ["infinite-context"];
  names = lib.attrNames pe.extensions;
  own = lib.filter (n: !lib.elem n prereq) names;
  entry = n:
    if builtins.pathExists (../packages + "/${n}/index.ts")
    then "./packages/${n}/index.ts"
    else throw "render: no package path for ${n}";

  # What pi itself provides (pi's packages documentation): peers, never bundled.
  host = [
    "@earendil-works/pi-agent-core"
    "@earendil-works/pi-ai"
    "@earendil-works/pi-coding-agent"
    "@earendil-works/pi-tui"
    "typebox"
  ];

  manifest = {
    name = "pi-economics";
    inherit version;
    private = true;
    type = "module";
    license = "MIT";
    keywords = ["pi-package"];
    description = "pi token economics: a token meter, online experiments and prompt-cache lifecycle, plus an analysis skill.";
    peerDependencies = lib.genAttrs host (_: "*");
    # The token meter's two CLIs (spec D8): `npm install -g <the pi clone>` links them.
    bin = lib.optionalAttrs pe.tokenMeter.enable {
      meter-report = "./packages/token-meter/bin/meter-report.ts";
      pi-analyse = "./packages/token-meter/bin/pi-analyse.ts";
    };
    pi =
      {extensions = map entry own;}
      // lib.optionalAttrs pe.analysisSkill.enable {skills = ["./skills"];};
  };

  tree = assert lib.assertMsg (failed == []) "render: F_P fails its assertions: ${lib.concatStringsSep "; " failed}";
    pkgs.runCommand "pi-economics-rendered" {nativeBuildInputs = [pkgs.jq pkgs.gnugrep pkgs.nodejs];} ''
      mkdir $out
      jq -S . ${pkgs.writeText "package.json" (builtins.toJSON manifest)} >$out/package.json
      export HOME=$TMPDIR/home
      mkdir -p "$HOME"
      node --experimental-strip-types --no-warnings ${./router-lists.ts} ${router} >$out/router-lists.json
      # Hygiene: no store path in a rendered file.
      for f in package.json router-lists.json; do
        if grep -qF /nix/store $out/$f; then
          echo "render: a store path in $f" >&2
          exit 1
        fi
      done
    '';

  # `nix run .#render`, from the repository root: the only writer of package.json
  # and token-meter's core/router-lists.json.
  app = pkgs.writeShellApplication {
    name = "pi-economics-render";
    runtimeInputs = [pkgs.coreutils];
    text = ''
      if ! { [ -f render/default.nix ] && [ -f packages/token-meter/index.ts ]; }; then
        echo "run from the pi-economics repository root" >&2
        exit 2
      fi
      cp --no-preserve=mode ${tree}/package.json package.json
      cp --no-preserve=mode ${tree}/router-lists.json packages/token-meter/core/router-lists.json
    '';
  };
in {inherit fp own manifest tree app version;}
