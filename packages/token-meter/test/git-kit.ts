// Real repositories for the git-port tests (PA2-5): the owner's global configuration (signing, hooks) cannot reach them.
import { execFileSync } from "node:child_process";
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const ENV = (date: string) => ({ ...process.env, GIT_CONFIG_GLOBAL: "/dev/null", GIT_CONFIG_NOSYSTEM: "1", GIT_AUTHOR_DATE: date, GIT_COMMITTER_DATE: date });
const DAY = "2026-10-05T10:00:00+00:00";
let clock = Date.parse(DAY);

/** `git` in `cwd`, committing as `u`; each call advances the commit date by a minute. */
export function git(cwd: string, ...args: string[]): string {
  clock += 60_000;
  const env = ENV(new Date(clock).toISOString().replace(/\.\d+Z$/, "+00:00"));
  return execFileSync("git", ["-C", cwd, "-c", "user.name=u", "-c", "user.email=u", "-c", "commit.gpgsign=false", ...args], { encoding: "utf8", env, stdio: ["ignore", "pipe", "ignore"] });
}
export const dirs: string[] = [];
export const scratch = (): string => { const d = mkdtempSync(join(tmpdir(), "rh-")); dirs.push(d); return d; };
export const cleanup = (): void => { for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true }); };
/** A repository on `main` with one commit per `[file, content]` (the file is written whole). */
export function repo(commits: Array<[string, string]> = [["a.txt", "a\n"]]): string {
  const d = scratch();
  git(d, "init", "-q", "-b", "main");
  for (const [f, c] of commits) commit(d, f, c);
  return d;
}
export function commit(d: string, file: string, content: string, msg = `edit ${file}`, sign: string[] = []): string {
  mkdirSync(join(d, file, ".."), { recursive: true });
  writeFileSync(join(d, file), content);
  git(d, "add", "-A");
  git(d, ...sign, "commit", "-q", "-m", msg, ...(sign.length ? ["-S"] : []));
  return git(d, "rev-parse", "HEAD").trim();
}

/** A stand-in gpg (outside any repository): it signs anything and, asked to verify, prints a `gpg:` line as gpg does. */
export function fakeGpg(): string {
  const p = join(scratch(), "gpg");
  writeFileSync(p, ["#!/bin/sh", 'case "$*" in', '  *--verify*) echo "gpg: Signature made by a stand-in" >&2; echo "[GNUPG:] GOODSIG 0 u"; exit 0;;',
    "  *) cat >/dev/null; echo '[GNUPG:] SIG_CREATED D 1 8 00 0 0' >&2; printf -- '-----BEGIN PGP SIGNATURE-----\\n\\nZmFrZQ==\\n-----END PGP SIGNATURE-----\\n';;", "esac", ""].join("\n"), { mode: 0o755 });
  return p;
}
/** A commit signed with `gpg` (see fakeGpg). */
export const signedCommit = (d: string, gpg: string, file: string, content: string): string => commit(d, file, content, `edit ${file}`, ["-c", `gpg.program=${gpg}`, "-c", "user.signingkey=u"]);
