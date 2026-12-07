// sched NOT-1..10: the session_start notice of the E17 findings in the newest scheduled report (pure parts first; the wiring at the end).
import { readdir, readFile, rename, writeFile } from "node:fs/promises";
import { join } from "node:path";

/** sched NOT-1: the names of the reports (`<YYYY-MM-DD>-<HHMM>-analysis.json`, the md's pair is not read). */
export const REPORT_JSON = /^\d{4}-\d{2}-\d{2}-\d{4}-analysis\.json$/;

/** The newest report: the greatest name by code units (the latest UTC run minute); undefined when none. */
export function newestReport(names: readonly string[]): string | undefined {
  return names.filter((n) => REPORT_JSON.test(n)).sort().at(-1);
}

/** The E17 findings of one report: the treat arm, the stopped strata and the PAUSE units, both in JSON order. */
export type Findings = { treat: string; stops: string[]; units: string[] };

const rec = (v: unknown): Record<string, unknown> | undefined => (typeof v === "object" && v !== null && !Array.isArray(v) ? (v as Record<string, unknown>) : undefined);
const list = (v: unknown): unknown[] => (Array.isArray(v) ? v : []);

/** sched NOT-2: `e17Harm` when it is an object; treat `?` when not a string; a stop is `status === "stop"` with a string `stratum`; a PAUSE unit is a string. */
export function findingsOf(report: unknown): Findings {
  const h = rec(rec(report)?.e17Harm);
  const treat = typeof h?.treat === "string" ? h.treat : "?";
  const stops = list(h?.strata).flatMap((s) => (rec(s)?.status === "stop" && typeof rec(s)?.stratum === "string" ? [rec(s)!.stratum as string] : []));
  const units = list(h?.pause).flatMap((p) => (typeof rec(p)?.unit === "string" ? [rec(p)!.unit as string] : []));
  return { treat, stops, units };
}

/** sched NOT-2: the finding keys, the unit of the seen file (NOT-10). */
export const keysOf = (f: Findings): string[] => [...f.stops.map((s) => `stop:${f.treat}:${s}`), ...f.units.map((u) => `pause:${f.treat}:${u}`)];

/** sched NOT-3: the one warning line for the findings given (the caller passes the new ones only); undefined when there are none. */
export function noticeText(f: Findings, mdPath: string): string | undefined {
  const n = f.units.length;
  const parts = [
    f.stops.length ? `STOP (${f.stops.join(", ")})` : "",
    n ? `PAUSE FOR OWNER REVIEW (${n} reverted ${f.treat}-arm merge${n === 1 ? "" : "s"}: ${f.units.join(", ")})` : "",
  ].filter(Boolean);
  return parts.length ? `pi-economics: E17 harm rule: ${parts.join("; ")} — see ${mdPath}` : undefined;
}

/** sched NOT-10: the seen findings of `.notice-seen.json` (`{"v":1,"findings":[…strings]}`); missing, unparsable or another shape → none. */
export function parseSeen(text: string | undefined): Set<string> {
  let v: unknown;
  try {
    v = JSON.parse(text ?? "");
  } catch {
    return new Set();
  }
  const o = rec(v);
  if (!o || o.v !== 1 || !Array.isArray(o.findings) || !o.findings.every((x) => typeof x === "string")) return new Set();
  return new Set(o.findings as string[]);
}

/** sched NOT-10: the seen file's text: the findings unique and sorted by code units (the default sort), one line. */
export const SEEN = ".notice-seen.json";
export const seenText = (keys: Iterable<string>): string => JSON.stringify({ v: 1, findings: [...new Set(keys)].sort() }) + "\n";

/** The file operations the notice uses (NOT-7): the reports and the seen file, nothing else. */
export type NoticeFs = {
  readdir(dir: string): Promise<string[]>;
  readFile(file: string): Promise<string>;
  writeFile(file: string, text: string): Promise<void>;
  rename(from: string, to: string): Promise<void>;
};

/** The pi API the notice uses: one handler, and the ctx it is given (read through the gate only). */
export type Ctx = { hasUI?: boolean; mode?: string; ui?: { notify?: (text: string, level: "warning") => unknown } };

/** sched NOT-4: an interactive session (TUI, or an RPC front-end) with a notify. */
const shows = (ctx: Ctx | undefined): boolean => ctx?.hasUI === true && (ctx.mode === "tui" || ctx.mode === "rpc") && typeof ctx.ui?.notify === "function";

/** sched NOT-8: registered from `install`'s guarded body. NOT-7: the handler does not await the work; `settled()` lets a test wait for it. */
export function installReportNotice(
  pi: { on(name: "session_start", handler: (e: unknown, ctx: Ctx) => unknown): unknown },
  deps: { agentDir: string; fs?: NoticeFs; pid?: number },
): { settled(): Promise<void> } {
  const fs = deps.fs ?? nodeFs;
  const dir = join(deps.agentDir, "reports");
  let last: Promise<void> = Promise.resolve();
  const run = async (ctx: Ctx): Promise<void> => {
    const newest = newestReport(await fs.readdir(dir));
    if (newest === undefined) return;
    const all = findingsOf(JSON.parse(await fs.readFile(join(dir, newest))));
    const seen = parseSeen(await fs.readFile(join(dir, SEEN)).catch(() => undefined));
    // NOT-5: only the findings not seen before; the line names those (NOT-3)
    const fresh: Findings = { treat: all.treat, stops: all.stops.filter((s) => !seen.has(`stop:${all.treat}:${s}`)), units: all.units.filter((u) => !seen.has(`pause:${all.treat}:${u}`)) };
    const text = noticeText(fresh, join(dir, newest.replace(/\.json$/, ".md")));
    if (text === undefined) return;
    ctx.ui!.notify!(text, "warning"); // NOT-6: a throw here records nothing
    // NOT-5, NOT-10: the union is written after the notify, through a tmp file renamed onto the seen file (NOT-7)
    const tmp = join(dir, `${SEEN}.${deps.pid ?? process.pid}.tmp`);
    try {
      await fs.writeFile(tmp, seenText([...seen, ...keysOf(all)]));
      await fs.rename(tmp, join(dir, SEEN));
    } catch {
      /* NOT-6: a failing write costs a repeat at the next start */
    }
  };
  pi.on("session_start", (_e, ctx) => {
    if (shows(ctx)) last = run(ctx).catch(() => {}); // NOT-6: silent
    return undefined;
  });
  return { settled: () => last };
}

const nodeFs: NoticeFs = {
  readdir: (d) => readdir(d),
  readFile: (f) => readFile(f, "utf8"),
  writeFile: (f, t) => writeFile(f, t),
  rename: (a, b) => rename(a, b),
};
