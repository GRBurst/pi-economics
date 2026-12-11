# pi-economics: rules for agents

The pi coding agent's token-economics stack as Home Manager components
(`programs.piEconomics.*`). Module contract: `docs/pi-economics.md`.
Markdown lives under `docs/`, except this file and `README.md`.

Comments cite the design record and the milestone plans (`spec §n`, decisions
`D…`, tasks `T…`, `M…`, plans by name). They were written while the components
moved out of the author's system configuration and are kept there, not in this
repository; the citations are provenance, not required reading. This
repository holds no plans; the author keeps them with their system
configuration.

## Commands

If a sandbox denies `~/.cache/nix`, point `XDG_CACHE_HOME` and
`XDG_DATA_HOME` at a writable cache directory before running `nix`.

The flake is read through git, so Nix sees only files in the index:
`git add` a new file before building.

The inputs `pi-setup` (its patched actor-subagents), `pi-task-router` (the
router this repository observes) and `pi-quota-wait` (the quota waiter whose
events the meter writes; `flake = false`) serve the checks only, and `pi-task-router`
the render of its exported lists (below): none is a component
of this repository (`docs/scope.md`); all are locked to their published
revisions. To test against an unpublished checkout, add
`--override-input pi-task-router git+file://<a checkout of it>` (or the same for
`pi-setup` or `pi-quota-wait`) and `--no-write-lock-file` to `o` below, and keep any local node out
of `flake.lock`. A change there (a router's test harness, a registry key) surfaces
here when the input moves: `log-contract` imports the router's `test/harness.ts`,
`test/fake-git.ts`, `test/fast.ts` (the preferred-member settings) and `test/git-repo.ts` (real git: the check's build has `git`);
`quota-wait-contract` imports the quota waiter's `extensions/quota-wait/` (its event builders).

Checks, one capped `nix build` each; never `nix flake check` without a memory cap:

    F=git+file://$PWD o=(--option eval-cache false) cap=$((20 * 1024 * 1024))
    names=$( (ulimit -v $cap && exec timeout -s KILL 300 nix eval --json "$F#checks.x86_64-linux" --apply builtins.attrNames "${o[@]}") ) &&
      names=$(jq -er '.[]' <<<"$names") || echo "LISTING FAILED"
    for c in $names; do
      (ulimit -v $cap && exec timeout -s KILL 900 nix build --no-link -L "$F#checks.x86_64-linux.$c" "${o[@]}") || echo "FAILED $c"
    done

Formatter: Alejandra. `nix build "$F#formatter.x86_64-linux" --no-link --print-out-paths`,
then `<out>/bin/alejandra <files>`.

Commits are unsigned: `git -c commit.gpgsign=false commit`.

## Versions

One version for the whole repository: the constant `version` in `render/default.nix` (the tag is `v` + it). A release
edits the constant, the `"version"` line of each `packages/<c>/package.json` (`render-package` fails until they equal
it), the README install line and `checks/pi-package/subset.json` (checked by `readme-package`), then `nix run .#render` writes the
root `package.json`.
The Nix derivation names (`pi-<c>-<version>`) follow the manifests; module-eval cases take the constant as their
`version` argument, never a literal version.

## Rules

- Tests first: every change starts with a failing check; a new check is seen red once.
- Checks match rendered text with `lib.hasPrefix`, `lib.hasSuffix`,
  `lib.splitString "\n"` or `builtins.replaceStrings [x] [""] t != t` (an infix
  test without a regex), never with `builtins.match` or `lib.hasInfix` on a
  large text (`hasInfix` is `builtins.match ".*x.*"`: a backtracking regex that
  can hang evaluation or overflow the stack; it is fine for a short string).
- Every assertion's message starts with `pi-economics:` and has a negative
  case in `checks/module-eval/cases/`.
- No import-from-derivation: assertions probe source paths (`checkPath`),
  checks read option values.
- The leak check scans every tracked file, without exclusion: no e-mail
  addresses (any case), home paths of named users (`/home/<name>`, quoted or
  not), `git+ssh` URLs, private (RFC 1918) or Tailscale (CGNAT /10)
  addresses, LAN host URLs (`http://<one-label host>`, not `localhost`) or
  names under `.local`, `.lan`, `.home.arpa`, `.ts.net`; a worktree's `.git`
  file is skipped.
  Fixtures use the user `u` and hosts `localhost`, `*.invalid` or one letter.
- `checks/pi-settings-migrate/legacy.nix` is the author's former script, kept
  verbatim as a test oracle, but for one example package name (below). Do
  not edit it otherwise.
- Name only the extensions this repository ships. A consumer's own (a
  provider login, a search tool) appear in docs, option texts and tests
  under neutral names (`auth-ext`, `search-ext`, `my-login`,
  `git:github.com/example/pi-auth@main`); the `boundary` check fails on the
  names of particular setups (its term list in `checks/boundary/`), outside
  `NOTICE`, `LICENSE`, the root `flake.lock` (pi-setup's inputs are locked
  there) and `patches/<input>/LICENSE` (it scans contents, binary ones too, and file and
  directory names, in the spellings `x-y`, `x_y`, `xy`).
- This repository measures and experiments; it does not route, gate, review or
  drive work (`docs/scope.md`). The router and the patched actor are other
  repositories', observed or used here through the check-only inputs, never
  copied back.
- A consumer's copy of a cross-extension API type gets an `iface.compare`
  check in `checks/default.nix` (spec §5.3); its sources hold no
  `tsconfig.json`.
- Patched upstreams: `patches/<input>/`, file names as the original system configuration had them;
  the module reads the input through its internal `src` option. Each
  `patches/<input>/` holds the upstream's `LICENSE` (the `license` check);
  the patch lists in the package files are explicit, so it is not a patch.
  Since 0.3.2 pi-infinite-context is built unpatched (upstream 9c08a04 or
  later, an assertion probes its `settings.ts`): `patches/pi-infinite-context/`
  holds only its `LICENSE`.
- `flake.lock` changes only when a task needs it.
- The root `package.json` (the pi package manifest) is written only by
  `nix run .#render` and compared by `render-package`; never edit it by hand.
  Its `bin` files carry the pinned shebang and mode 755 (`pi-package-manifest`).
- `packages/token-meter/core/router-lists.json` (the lists the router exports,
  which token-meter's contract reads as data) is likewise written only by
  `nix run .#render` from the `pi-task-router` input and compared by
  `render-package`: a router release that grows a list is an input bump and a
  render. `log-contract` writes a line for each value of the router's enumerated
  lists (`ENUMS_V2`, `FALLBACKS`, `ROLES`, `REASONS`, `TRIGGERS`, `TRIPS`) by
  itself, and `render-package` alone covers `FACTORS`' levels; only a new event
  of those lists needs a line template, an entry of its `LINE` table
  (`checks/log-contract/contract.ts`).
- The three `packages/<c>/core/runtime-guard.ts` are identical copies of
  token-meter's (`runtime-guard-copies`; its tests stand for all): change one,
  `cp` it to the others. Its line `const CHANNEL = "pi-economics:claim:v1";`
  is a wire protocol shared with the pi-task-router package, whose own copy
  must hold the same line (`runtime-guard-copies` reads the input): never
  change it.
  Each `index.ts` wraps its body in `guardSingleCopy`, which claims the
  component and runs the body at `session_start`, never at load (pi may load a
  copy and drop it from the final set; only a copy that starts competes). A
  component that needs the actor's API decides there too. Register nothing
  outside the guarded body.
  The body must not register flags or providers (pi reads them before
  `session_start`); it is also never run in a host that does not bind extensions.
- The package checks (`checks/pi-package/`) run pi 1.6 offline and find loaded
  extensions by its `PI_TIMING=1` factory lines (undocumented, pinned to the
  locked pi); `pi -p` fires no `message_end`, so it writes no meter line.
- README's "Without Nix" is checked by the module-eval case `readme-package`
  (install line = manifest version, the subset block = `checks/pi-package/subset.json`).
