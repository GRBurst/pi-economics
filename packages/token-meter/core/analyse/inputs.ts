// sched REP-1, REP-3..6: the input manifest of a pi-analyse run (types, the UTC day rule, the file entries, the md section).
import { createHash } from "node:crypto";
import type { LogName } from "./logs.ts";

/** One file the run read: `name` is relative to its log's directory (settings: to the agent dir); never an absolute path. */
export type InputFile = { log: LogName | "settings"; name: string; bytes: number; sha256: string };
/** One repository the run read: `name` is `repos[i]` (settings) or `--repo #j`; the rest is repoState (bin/repo-history.ts). */
export type InputRepo = { name: string; repoId?: string; head?: string; refs?: string };
/** The manifest of a run (JSON `inputs`); `since`/`until` absent when not given. */
export type Inputs = { version: string; since?: string; until?: string; asOf: string; files: InputFile[]; repos: InputRepo[] };

export const utcDayBefore = (now: Date): string =>
  new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate() - 1)).toISOString().slice(0, 10);

/** sched REP-3: the manifest entry of the very buffer that was parsed. */
export const fileEntry = (log: InputFile["log"], name: string, buf: Uint8Array): InputFile => ({
  log,
  name,
  bytes: buf.length,
  sha256: createHash("sha256").update(buf).digest("hex"),
});

/** sched L3: code-unit order (not localeCompare), by log then name. */
const cmp = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0);
export const byLogName = (a: InputFile, b: InputFile): number => cmp(a.log, b.log) || cmp(a.name, b.name);

/** sched REP-6, spec §3: the `## Inputs` section (the md's last one). */
export function renderInputs(i: Inputs): string {
  const period = `since ${i.since ?? "the first line"}, until ${i.until ?? "none"}`;
  const table = i.files.map((f) => `| ${f.log} | ${f.name} | ${f.bytes} | ${f.sha256} |`);
  const short = (v: string | undefined, n: number) => (v === undefined ? "?" : v.slice(0, n));
  const repos = i.repos.map((r) => `${r.name} ${r.repoId ?? "?"} HEAD ${short(r.head, 12)} refs ${short(r.refs, 12)}`);
  return [
    "",
    "## Inputs",
    "",
    `as of ${i.asOf} (${period}); token-meter ${i.version}`,
    "| log | file | bytes | sha256 |",
    ...table,
    repos.length ? `repositories: ${repos.join(", ")}` : "repositories: none",
    "",
  ].join("\n");
}
