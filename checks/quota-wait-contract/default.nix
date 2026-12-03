# The quota-wait contract (quota-wait spec R29, design §5.3): contract.ts
# builds events with quota-wait's real constructors (the pi-quota-wait input's
# core/events.ts), emits them through token-meter's real code path on its test
# fake of pi, and requires each meter line to be the event (`type` written as
# `phase`) with the meter's kind, joins and billing.
#
# The input's extension directory is copied next to this repository's
# packages, so contract.ts's relative imports read the real constructors.
{
  lib,
  runCommand,
  nodejs,
  # The pi-quota-wait input (a store path, flake = false).
  quotaWait,
}: let
  own = lib.fileset.toSource {
    root = ../..;
    fileset = lib.fileset.unions [
      ./contract.ts
      ../../packages/token-meter
    ];
  };
in
  runCommand "check-quota-wait-contract" {nativeBuildInputs = [nodejs];} ''
    set -euo pipefail
    export HOME=$TMPDIR/home
    mkdir -p "$HOME"
    tree=$TMPDIR/tree
    cp -r ${own} "$tree"
    chmod -R u+w "$tree"
    cp -r ${quotaWait}/extensions/quota-wait "$tree/quota-wait"
    node --experimental-strip-types --no-warnings "$tree/checks/quota-wait-contract/contract.ts" "$TMPDIR/work"
    touch "$out"
  ''
