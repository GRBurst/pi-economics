#!/usr/bin/env -S node --experimental-strip-types --no-warnings
// Usage: pi-analyse [--since YYYY-MM-DD] [--until YYYY-MM-DD] [--agent-dir P] [--out DIR] [--repo P]... [--check] [--apply]
// On-demand analysis of pi's own logs (fields in <agentDir>/LOGS.md). Writes <out>/<YYYY-MM-DD>-<HHMM>-analysis.md
// and .json (UTC time of the run; default out: <agentDir>/reports). --check only checks the data contract for the period and
// exits 1 when a required field is missing. --apply also writes the kill-switch arms and the posterior to
// <agentDir>/experiments/state.json (atomically; the v1–v4 designs flat, the v2 engine's per design and stratum under `designs.<id>.<stratum>`); without it
// nothing outside <out> is written.
import { mkdirSync, readdirSync, readFileSync, renameSync, statSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { basename, isAbsolute, join } from "node:path";
import { analyse, applyKill, inPeriod, renderAnalysis, reportName, type FileInfo, type LogName, type Logs } from "../core/analyse.ts";
import { asOfStar } from "../core/analyse/router-section.ts";
import { V2_SCOPE } from "../core/arms.ts";
import { readState } from "../core/state-file.ts";
import { check, renderProblems } from "../core/contract.ts";
import { parseSettings } from "../core/settings.ts";
import { byLogName, fileEntry, renderInputs, type Inputs, type InputFile } from "../core/analyse/inputs.ts";
import { gitHistory, repoState } from "./repo-history.ts";
import { utcDayBefore } from "../core/analyse/inputs.ts";

const USAGE = "usage: pi-analyse [--since YYYY-MM-DD] [--until YYYY-MM-DD|yesterday] [--agent-dir P] [--out DIR] [--repo P]... [--check] [--apply]\n";
const args = process.argv.slice(2);
const now = new Date(); // sched REP-2: the one clock of the run (--until yesterday, asOf, generated, the file name)
const FLAGS = ["--check", "--apply"];
const VALUED = ["--since", "--until", "--agent-dir", "--out"];
const opt: Record<string, string> = {};
const repoArgs: string[] = []; // --repo is repeatable: git checkouts whose merges are checked for reverts
for (let i = 0; i < args.length; i++) {
  if (FLAGS.includes(args[i])) continue;
  if (args[i] === "--repo" && args[i + 1] !== undefined) {
    if (!isAbsolute(args[i + 1])) { process.stderr.write(`pi-analyse: --repo needs an absolute path\n${USAGE}`); process.exit(2); }
    repoArgs.push(args[++i]);
    continue;
  }
  if (VALUED.includes(args[i]) && args[i + 1] !== undefined) { opt[args[i]] = args[++i]; continue; }
  process.stderr.write(`pi-analyse: unknown argument ${args[i]}\n${USAGE}`);
  process.exit(2);
}
// sched REP-1: `yesterday` is the UTC day before the run's UTC day, resolved once, before the day check
if (opt["--until"] === "yesterday") opt["--until"] = utcDayBefore(now);
for (const k of ["--since", "--until"]) {
  if (opt[k] !== undefined && !/^\d{4}-\d{2}-\d{2}$/.test(opt[k])) {
    process.stderr.write(`pi-analyse: ${k} wants a UTC day YYYY-MM-DD, got ${opt[k]}\n${USAGE}`);
    process.exit(2);
  }
}
const agentDir = opt["--agent-dir"] ?? process.env.PI_CODING_AGENT_DIR ?? join(homedir(), ".pi", "agent");
const period = { since: opt["--since"], until: opt["--until"] };
const pkgVersion: string = JSON.parse(readFileSync(new URL("../package.json", import.meta.url), "utf8")).version; // sched REP-5

const files: FileInfo[] = [];
// sched REP-3, D11: every file the run reads is recorded from the very buffer it parses (the manifest's `inputs.files`).
const hashes: InputFile[] = [];
/** The text of `file` (undefined when unreadable), recorded as the input `log`/`name`. */
function readHashed(log: InputFile["log"], name: string, file: string): string | undefined {
  let buf: Buffer;
  try { buf = readFileSync(file); } catch (e) {
    // review m1: a log that is listed but unreadable fails the run (base did); missing settings files are defaults
    if (log !== "settings") { process.stderr.write(`pi-analyse: ${log}/${name} unreadable (${(e as NodeJS.ErrnoException).code ?? "error"})\n`); process.exit(1); }
    return undefined;
  }
  hashes.push(fileEntry(log, name, buf));
  return buf.toString("utf8");
}
/** Every parsable line of `file`, or of every *.jsonl in the directory `path` (missing → none; torn lines are counted). */
function read(log: LogName, path: string): any[] {
  let names: string[] = [];
  try { names = statSync(path).isDirectory() ? readdirSync(path).filter((n) => n.endsWith(".jsonl")).sort().map((n) => join(path, n)) : [path]; } catch { /* no such log */ }
  const out: unknown[] = [];
  for (const file of names) {
    const info = { log, file, lines: 0, unparsable: 0 };
    for (const raw of (readHashed(log, basename(file), file) ?? "").split("\n")) {
      if (!raw.trim()) continue;
      info.lines += 1;
      try { out.push(JSON.parse(raw)); } catch { info.unparsable += 1; }
    }
    files.push(info);
  }
  return out;
}
/** A settings file of the agent dir, by its path relative to it (recorded as an input). */
const readJson = (rel: string): any => { try { return JSON.parse(readHashed("settings", rel, join(agentDir, rel)) ?? ""); } catch { return undefined; } };

const { dir: meterDir, plans, currency, e1SplitAt, repos } = parseSettings(readHashed("settings", "token-meter/settings.json", join(agentDir, "token-meter", "settings.json")), (m) => process.stderr.write(`pi-analyse: ${m}\n`)); // no usable plan entry ({}): the report says every unit was counted as api
// Repositories are found by their repoId; a path that is no repository root is named by its index in the settings file, or its --repo number, never printed.
const repoPaths = [...repos.map((r) => r.path), ...repoArgs], repoNames = [...repos.map((r) => `repos[${r.index}]`), ...repoArgs.map((_, j) => `--repo #${j + 1}`)];
// Only the report reads them: --check runs no git.
const history = repoPaths.length && !args.includes("--check") ? gitHistory(repoPaths) : undefined;
for (const i of history?.missing ?? []) process.stderr.write(`pi-analyse: ${repoNames[i]}: no repository root found (git missing, path missing or not a repository root)\n`);
const logs: Logs = {
  meter: read("meter", isAbsolute(meterDir) ? meterDir : join(agentDir, meterDir)),
  outcomes: read("outcomes", join(agentDir, "task-router", "outcomes")),
  assignments: read("assignments", join(agentDir, "experiments", "assignments.jsonl")),
  guards: read("guards", join(agentDir, "guards")),
  files,
  expSettings: readJson("experiments/settings.json"),
  routerSettings: readJson("task-router/settings.json"),
  plans,
  currencyRates: currency.rates,
  ...(e1SplitAt === "" ? {} : { e1SplitAt }),
  ...(history ? { repos: history } : {}),
  asOf: asOfStar(now.toISOString(), period), // sched REP-2: capped at the end of --until's day
};

if (args.includes("--check")) {
  const p = inPeriod(logs, period);
  const assignments = inPeriod({ ...logs, guards: logs.assignments }, period).guards;
  const problems = check({ ...p, assignments }, logs);
  process.stdout.write(renderProblems(problems));
  process.exit(problems.length ? 1 : 0);
}

const writeAtomic = (file: string, body: string) => {
  const tmp = `${file}.${process.pid}.tmp`;
  writeFileSync(tmp, body);
  renameSync(tmp, file);
};
const a = analyse(logs, period);
const out = opt["--out"] ?? join(agentDir, "reports");
mkdirSync(out, { recursive: true });
const base = join(out, reportName(now));
const inputs: Inputs = { version: pkgVersion, since: period.since, until: period.until, asOf: logs.asOf!, files: hashes.sort(byLogName), repos: repoPaths.flatMap((p, i) => (history?.missing.includes(i) ? [] : [{ name: repoNames[i], ...repoState(p) }])) }; // sched REP-3..5
writeAtomic(`${base}.md`, renderAnalysis(a, now) + renderInputs(inputs));
writeAtomic(`${base}.json`, JSON.stringify({ generated: now.toISOString(), inputs, ...a }, null, 2) + "\n");
process.stdout.write(`${base}.md\n${base}.json\n$${a.cost.totalUsd.toFixed(2)} over ${a.cost.activeHours.toFixed(1)} active h; ${a.quality.problems.length} contract problem(s); kill switch: ${[...Object.keys(a.guards.kill), ...a.guards.perStratum.flatMap((s) => Object.keys(s.kill).map((k) => `${s.design}/${s.stratum}:${k}`))].join(", ") || "none"}\n${V2_SCOPE}\n`);
if (args.includes("--apply")) {
  const exp = join(agentDir, "experiments");
  mkdirSync(exp, { recursive: true });
  const file = join(exp, "state.json");
  let old: any;
  try { old = readState(file); } catch (e: any) { process.stderr.write(`pi-analyse: ${e.message}\n`); process.exit(1); }
  const next = applyKill(old, a);
  writeAtomic(file, JSON.stringify(next, null, 2) + "\n");
  process.stdout.write(`${file}: disabled: ${next.disabled.join(", ") || "none"}\n`);
}
