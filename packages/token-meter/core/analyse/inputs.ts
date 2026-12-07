// sched REP-1, REP-3..6: the input manifest of a pi-analyse run (types, the UTC day rule, the file entries, the md section).
import { createHash } from "node:crypto";
import type { LogName } from "./logs.ts";

/** One file the run read: `name` is relative to its log's directory (settings: to the agent dir); never an absolute path. */
export type InputFile = { log: LogName | "settings"; name: string; bytes: number; sha256: string };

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

/** sched REP-6 (stub until T6): the md section. */
export const renderInputs = (_i: unknown): string => "\n## Inputs\n";
