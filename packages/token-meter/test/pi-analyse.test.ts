import { after, test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { createHash } from "node:crypto";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { world } from "./world.ts";
import { utcDayBefore } from "../core/analyse/inputs.ts";

const BIN = join(dirname(fileURLToPath(import.meta.url)), "..", "bin", "pi-analyse.ts");
const run = (args: string[]) => spawnSync(process.execPath, ["--experimental-strip-types", "--no-warnings", BIN, ...args], { encoding: "utf8" });
const jsonl = (rows: object[]) => rows.map((r) => JSON.stringify(r)).join("\n") + "\n";

/** The world's four logs at their real paths under a fresh agent dir (one torn meter line). */
function agentDir(edit: (w: ReturnType<typeof world>) => void = () => {}): string {
  const dir = mkdtempSync(join(tmpdir(), "pi-analyse-"));
  dirs.push(dir); // removed with the git test repositories after the file's tests
  const w = world();
  edit(w);
  const put = (rel: string, body: string) => { mkdirSync(dirname(join(dir, rel)), { recursive: true }); writeFileSync(join(dir, rel), body); };
  put("meter/2026-10.jsonl", jsonl(w.meter) + '{"ts":"2026-10-05T1\n');
  put("task-router/outcomes/2026-10.jsonl", jsonl(w.outcomes));
  put("experiments/assignments.jsonl", jsonl(w.assignments));
  put("guards/events.jsonl", jsonl(w.guards));
  put("experiments/settings.json", JSON.stringify({ guards: { minSessions: 2, threshold: 0.2, peekThreshold: 5, correctionThreshold: 5, ratingThreshold: 5 } }));
  return dir;
}

test("pi-analyse writes <out>/<date>-<HHMM>-analysis.md and .json (UTC time of the run) with all seven sections", () => {
  const dir = agentDir();
  const out = join(dir, "reports");
  const before = new Date().toISOString().slice(0, 16);
  const r = run(["--agent-dir", dir, "--out", out, "--since", "2026-10-01", "--until", "2026-10-31"]);
  const after = new Date().toISOString().slice(0, 16);
  assert.equal(r.status, 0, r.stderr);
  const files = readdirSync(out).sort();
  assert.equal(files.length, 2);
  assert.match(files[0], /^\d{4}-\d{2}-\d{2}-\d{4}-analysis\.json$/);
  assert.match(files[1], /^\d{4}-\d{2}-\d{2}-\d{4}-analysis\.md$/);
  const stamp = (f: string) => f.slice(0, 15).replace(/^(\d{4}-\d{2}-\d{2})-(\d{2})(\d{2})$/, "$1T$2:$3");
  assert.ok(stamp(files[1]) >= before && stamp(files[1]) <= after, `${files[1]} is not the UTC minute of the run (${before} – ${after})`);
  const md = readFileSync(join(out, files[1]), "utf8");
  for (const h of ["## Budget", "## Fleet", "## Cache", "## Levers", "## Experiments", "## Router", "## Guards", "## Data quality"]) assert.ok(md.includes(h), h);
  assert.match(md, /2026-10\.jsonl 1/); // the torn line is reported
  const tables = JSON.parse(readFileSync(join(out, files[0]), "utf8"));
  assert.ok(Math.abs(tables.cost.totalUsd - 47.7) < 1e-9);
  assert.deepEqual(tables.experiment.designs.map((d: any) => d.design), ["v1", "v2"]);
  assert.match(r.stdout, /analysis\.md/);
  // without --apply the kill switch only reports
  assert.equal(existsSync(join(dir, "experiments", "state.json")), false);
});

test("the default report dir is <agentDir>/reports", () => {
  const dir = agentDir();
  assert.equal(run(["--agent-dir", dir]).status, 0);
  assert.equal(readdirSync(join(dir, "reports")).length, 2);
});

test("--apply writes the kill-switch arms and the posterior to experiments/state.json", () => {
  const dir = agentDir();
  const r = run(["--agent-dir", dir, "--out", join(dir, "r"), "--apply"]);
  assert.equal(r.status, 0, r.stderr);
  const s = JSON.parse(readFileSync(join(dir, "experiments", "state.json"), "utf8"));
  assert.deepEqual(s.disabled, ["++++++"]);
  assert.ok(s.posterior["------"]);
  assert.match(r.stdout, /disabled: \+\+\+\+\+\+/);
});

test("--check exits 0 on complete logs and writes no report", () => {
  const dir = agentDir();
  const r = run(["--agent-dir", dir, "--check"]);
  assert.equal(r.status, 0, r.stdout + r.stderr);
  assert.match(r.stdout, /contract ok/);
  assert.equal(existsSync(join(dir, "reports")), false);
});

test("--check exits 1 and names the missing field; only lines of the period count", () => {
  const dir = agentDir((w) => { w.meter = w.meter.map((l) => (l.sessionId === "c2" ? (({ parentSessionId, ...r }) => r)(l) : l)); });
  const r = run(["--agent-dir", dir, "--check"]);
  assert.equal(r.status, 1);
  assert.match(r.stdout, /meter: 2 line\(s\) miss parentSessionId/);
  assert.equal(run(["--agent-dir", dir, "--check", "--until", "2026-10-04"]).status, 0);
});

test("bad arguments exit 2 with usage", () => {
  const r = run(["--since", "yesterday"]);
  assert.equal(r.status, 2);
  assert.match(r.stderr, /usage: pi-analyse/);
});

test("pi-analyse reads `plans` from token-meter/settings.json: the experiment strata are the billing classes; without the setting every unit is api and the report says so (M2c)", () => {
  const strata = (dir: string): string[] => {
    const out = join(dir, "reports");
    assert.equal(run(["--agent-dir", dir, "--out", out]).status, 0);
    const md = readdirSync(out).find((f) => f.endsWith(".md"))!;
    const json = JSON.parse(readFileSync(join(out, readdirSync(out).find((f) => f.endsWith(".json"))!), "utf8"));
    assert.equal(json.experiment.designs[0].plansAbsent, readFileSync(join(out, md), "utf8").includes("plans absent"));
    return json.experiment.designs[0].strata.map((s: any) => s.stratum);
  };
  assert.deepEqual(strata(agentDir()), ["api"]);
  const dir = agentDir();
  mkdirSync(join(dir, "token-meter"), { recursive: true });
  writeFileSync(join(dir, "token-meter", "settings.json"), JSON.stringify({ plans: { anthropic: { billing: "subscription", windows: ["5h"] } } }));
  assert.deepEqual(strata(dir), ["subscription"]);
});

test("pi-analyse without a plans setting (the CLI passes {}): Budget says plans absent, JSON budget.plansAbsent is true and the cash cells of guessed api rows are upper bounds; with a plan neither (M4 review M3)", () => {
  const read = (dir: string) => {
    const out = join(dir, "reports");
    assert.equal(run(["--agent-dir", dir, "--out", out]).status, 0);
    return { md: readFileSync(join(out, readdirSync(out).find((f) => f.endsWith(".md"))!), "utf8"), json: JSON.parse(readFileSync(join(out, readdirSync(out).find((f) => f.endsWith(".json"))!), "utf8")) };
  };
  const bare = read(agentDir());
  assert.equal(bare.json.budget.plansAbsent, true);
  const budgetText = bare.md.split("\n## Budget\n")[1].split(/\n## /)[0];
  assert.ok(budgetText.includes("plans absent"));
  assert.match(budgetText, /\| api \| \d+ \| [\d.]+ \| ≤ [\d.]+ \(billing class guessed: no plan\) \|/);
  assert.match(bare.md.split("\n## Fleet\n")[1], /\| cash \$ \| ≤ [\d.]+ \(billing class guessed: no plan\) \|/);
  const dir = agentDir();
  mkdirSync(join(dir, "token-meter"), { recursive: true });
  writeFileSync(join(dir, "token-meter", "settings.json"), JSON.stringify({ plans: { anthropic: { billing: "subscription", windows: ["5h"] }, openrouter: { billing: "api" } } }));
  const told = read(dir);
  assert.equal(told.json.budget.plansAbsent, false);
  assert.ok(!told.md.includes("billing class guessed"));
  assert.ok(!told.md.split("\n## Budget\n")[1].split(/\n## /)[0].includes("plans absent"));
});

test("review M2 (M5c): --apply says where the v2 designs' state is written and keeps the designs it does not rewrite", () => {
  const dir = agentDir();
  const designs = { b4d458675108: { api: { posterior: {}, disabled: ["111"] } } };
  writeFileSync(join(dir, "experiments", "state.json"), JSON.stringify({ disabled: [], designs }));
  const r = run(["--agent-dir", dir, "--out", join(dir, "r"), "--apply"]);
  assert.equal(r.status, 0, r.stderr);
  assert.deepEqual(JSON.parse(readFileSync(join(dir, "experiments", "state.json"), "utf8")).designs, designs);
  const lines = r.stdout.split("\n");
  assert.ok(lines.some((l) => l.startsWith("kill switch and posterior: per design and stratum for the v2 engine's designs (state.json `designs.<id>.<stratum>`")), r.stdout);
});

test("review L1: --apply refuses to overwrite a state.json that exists but does not parse (the other designs' kills would be lost): notice, non-zero exit, file untouched", () => {
  const dir = agentDir();
  const file = join(dir, "experiments", "state.json");
  const torn = '{"designs": {"zzzzzzzzzzzz": {"api": {"disabled": ["1"]}}';
  writeFileSync(file, torn);
  const r = run(["--agent-dir", dir, "--out", join(dir, "r"), "--apply"]);
  assert.notEqual(r.status, 0);
  assert.ok(r.stderr.includes("state.json") && r.stderr.includes("not valid JSON"), r.stderr);
  assert.equal(readFileSync(file, "utf8"), torn);
  writeFileSync(file, "[]"); // valid JSON but no object
  assert.notEqual(run(["--agent-dir", dir, "--out", join(dir, "r"), "--apply"]).status, 0);
});

test("PA e1SplitAt from token-meter/settings.json reaches the JSON routerArms.e1.splitAt; unset or unparsable, the section has one period", () => {
  const dir = agentDir();
  const split = (settings: object) => {
    mkdirSync(join(dir, "token-meter"), { recursive: true });
    writeFileSync(join(dir, "token-meter", "settings.json"), JSON.stringify(settings));
    const out = join(dir, `r${Math.random()}`);
    const r = run(["--agent-dir", dir, "--out", out]);
    assert.equal(r.status, 0, r.stderr);
    return { json: JSON.parse(readFileSync(join(out, readdirSync(out).find((f) => f.endsWith(".json"))!), "utf8")), stderr: r.stderr };
  };
  assert.equal(split({ e1SplitAt: "2026-10-05T10:35:00Z" }).json.routerArms.e1.splitAt, "2026-10-05T10:35:00Z");
  assert.equal(split({}).json.routerArms.e1.splitAt, undefined);
  assert.equal(split({ e1SplitAt: "last week" }).json.routerArms.e1.splitAt, undefined);
});

test("PA settings repos: a relative entry is ignored with one warning on stderr, the run goes on", () => {
  const dir = agentDir();
  mkdirSync(join(dir, "token-meter"), { recursive: true });
  writeFileSync(join(dir, "token-meter", "settings.json"), JSON.stringify({ repos: ["/srv/a", "rel/b"] }));
  const r = run(["--agent-dir", dir, "--out", join(dir, "r")]);
  assert.equal(r.status, 0, r.stderr);
  assert.deepEqual(r.stderr.split("\n").filter((l) => l.startsWith("pi-analyse: settings repos")), ["pi-analyse: settings repos[1]: not an absolute path, ignored"]);
});

// --- PA2-6: --repo and settings repos reach the revert analysis; no path reaches an output
import { repoIdOf } from "../bin/repo-history.ts";
import { cleanup, commit, dirs, git, repo, scratch } from "./git-kit.ts";

/** An agent dir whose outcome log holds one merged line of the repository `r` (base..commit are its two commits). */
function mergedWorld(r: string): string {
  const [base, head] = git(r, "rev-list", "--reverse", "HEAD").trim().split("\n");
  return agentDir((w) => { w.outcomes.push({ v: 2, ts: "2026-10-05T10:00:00.000Z", event: "merge", taskId: "lm/x", outcome: "merged", base, commit: head, target: "main", repo: "r", repoId: repoIdOf(r) }); });
}
const reportOf = (dir: string, out: string) => {
  const names = readdirSync(out);
  return { md: readFileSync(join(out, names.find((f) => f.endsWith(".md"))!), "utf8"), json: readFileSync(join(out, names.find((f) => f.endsWith(".json"))!), "utf8") };
};

test("--repo needs an absolute path: exit 2 with the message", () => {
  const r = run(["--agent-dir", agentDir(), "--repo", "rel/path"]);
  assert.equal(r.status, 2);
  assert.ok(r.stderr.split("\n").includes("pi-analyse: --repo needs an absolute path"), r.stderr);
});

test("--repo and settings repos: an absolute repository root gives its merged lines a status; neither report nor streams hold a path", () => {
  const r = repo([["a.txt", "1\n"]]);
  commit(r, "a.txt", "2\n");
  for (const via of ["flag", "settings"]) {
    const dir = mergedWorld(r), out = join(dir, "r");
    if (via === "settings") { mkdirSync(join(dir, "token-meter")); writeFileSync(join(dir, "token-meter", "settings.json"), JSON.stringify({ repos: [r] })); }
    const res = run(["--agent-dir", dir, "--out", out, ...(via === "flag" ? ["--repo", r] : [])]);
    assert.equal(res.status, 0, res.stderr);
    const { md, json } = reportOf(dir, out), q = JSON.parse(json).routerQuality;
    assert.deepEqual(q.reverts.byRepo.map((x: any) => [x.merged, x.clean, x["repository not configured"]]), [[1, 1, 0]], via);
    for (const text of [md, json, res.stdout, res.stderr]) assert.ok(!text.includes(r), `${via}: the path is in an output`);
  }
  const none = run(["--agent-dir", mergedWorld(r), "--out", join(scratch(), "o")]);
  assert.equal(none.status, 0, none.stderr);
});

test("a configured path that is no repository root warns by its index in the settings file (or its --repo number), never its path; the run goes on", () => {
  const good = repo(), plain = join(good, "sub"), missing = join(scratch(), "missing");
  mkdirSync(plain);
  const dir = mergedWorld(good), out = join(dir, "r");
  mkdirSync(join(dir, "token-meter"));
  writeFileSync(join(dir, "token-meter", "settings.json"), JSON.stringify({ repos: ["rel/x", good, plain] }));
  const res = run(["--agent-dir", dir, "--out", out, "--repo", good, "--repo", missing]);
  assert.equal(res.status, 0, res.stderr);
  const warn = (who: string) => `pi-analyse: ${who}: no repository root found (git missing, path missing or not a repository root)`;
  assert.deepEqual(res.stderr.split("\n").filter((l) => l.includes("no repository root")), [warn("repos[2]"), warn("--repo #2")]);
  const { md, json } = reportOf(dir, out);
  for (const p of [good, plain, missing]) for (const text of [md, json, res.stdout, res.stderr]) assert.ok(!text.includes(p), "a path is in an output");
});

test("--check reads no repository: no git runs, no repository warning", () => {
  const dir = agentDir();
  const r = run(["--agent-dir", dir, "--check", "--repo", join(scratch(), "missing")]);
  assert.equal(r.status, 0, r.stderr);
  assert.ok(!r.stderr.includes("no repository root"), r.stderr);
});

after(cleanup);

test("--until yesterday: the UTC day before the run (sched REP-1 c), the report records that day", () => {
  const dir = agentDir(), out = join(dir, "r");
  // review m3: run under a far zone; the expected days are computed here with Date.UTC, not by the function under test
  const dayBefore = (t: Date) => new Date(Date.UTC(t.getUTCFullYear(), t.getUTCMonth(), t.getUTCDate() - 1)).toISOString().slice(0, 10);
  const before = dayBefore(new Date());
  const r = spawnSync(process.execPath, ["--experimental-strip-types", "--no-warnings", BIN, "--agent-dir", dir, "--out", out, "--until", "yesterday"], { encoding: "utf8", env: { ...process.env, TZ: "Pacific/Kiritimati" } });
  const after = dayBefore(new Date());
  assert.equal(r.status, 0, r.stderr);
  assert.ok([before, after].includes(JSON.parse(reportOf(dir, out).json).quality.period.until), "pi-economics: --until yesterday is not the UTC day before the run");
});

// sched REP-2 (guard: it passed before the change, cutOf already caps the windows at PA-4). AC: no behaviour change; the run's
// single instant is the end of --until's day, recorded as inputs.asOf (T4d).
test("asOf under until (guard, REP-2): a merge 3 days before --until's last day with no revert is pending, not clean", () => {
  const r = repo([["a.txt", "1\n"]]);
  commit(r, "a.txt", "2\n");
  const [base, head] = git(r, "rev-list", "--reverse", "HEAD").trim().split("\n");
  const dir = agentDir((w) => { w.outcomes.push({ v: 2, ts: "2026-10-28T12:00:00.000Z", event: "merge", taskId: "lm/x", outcome: "merged", base, commit: head, target: "main", repo: "r", repoId: repoIdOf(r) }); });
  const out = join(dir, "r");
  const res = run(["--agent-dir", dir, "--out", out, "--until", "2026-10-31", "--repo", r]);
  assert.equal(res.status, 0, res.stderr);
  const q = JSON.parse(reportOf(dir, out).json).routerQuality;
  assert.deepEqual(q.reverts.byRepo.map((x: any) => [x.merged, x.pending, x.clean]), [[1, 1, 0]], "pi-economics: the window is open at the end of --until's day, so the merge is pending");
});

test("inputs files (sched REP-3 a–c, REP-6): one entry per file read, relative names, bytes and sha256 of the file, sorted; a changed byte changes one sha", () => {
  const dir = agentDir(), out = join(dir, "r");
  const put = (rel: string, body: string) => { mkdirSync(dirname(join(dir, rel)), { recursive: true }); writeFileSync(join(dir, rel), body); };
  put("token-meter/settings.json", JSON.stringify({ dir: "meter" }));
  put("task-router/settings.json", JSON.stringify({}));
  const rel = [
    ["assignments", "experiments/assignments.jsonl"], ["guards", "guards/events.jsonl"], ["meter", "meter/2026-10.jsonl"],
    ["outcomes", "task-router/outcomes/2026-10.jsonl"], ["settings", "experiments/settings.json"], ["settings", "task-router/settings.json"], ["settings", "token-meter/settings.json"],
  ] as const;
  const names: Record<string, string> = { "experiments/assignments.jsonl": "assignments.jsonl", "guards/events.jsonl": "events.jsonl", "meter/2026-10.jsonl": "2026-10.jsonl", "task-router/outcomes/2026-10.jsonl": "2026-10.jsonl" };
  const expected = () => rel.map(([log, p]) => ({
    log, name: names[p] ?? p, bytes: statSync(join(dir, p)).size, sha256: createHash("sha256").update(readFileSync(join(dir, p))).digest("hex"),
  })).sort((a, b) => (a.log < b.log ? -1 : a.log > b.log ? 1 : a.name < b.name ? -1 : a.name > b.name ? 1 : 0));
  const first = run(["--agent-dir", dir, "--out", out]);
  assert.equal(first.status, 0, first.stderr);
  const inputs1 = JSON.parse(reportOf(dir, out).json).inputs;
  assert.deepEqual(inputs1.files, expected(), "pi-economics: the manifest does not list the files read, as they are");
  assert.ok(!JSON.stringify(inputs1).includes(dir), "pi-economics: an input entry holds the agent dir path");
  // one changed byte (the guards log): exactly its entry's sha256 changes
  put("guards/events.jsonl", readFileSync(join(dir, "guards/events.jsonl"), "utf8") + " ");
  const out2 = join(dir, "r2");
  assert.equal(run(["--agent-dir", dir, "--out", out2]).status, 0);
  const inputs2 = JSON.parse(reportOf(dir, out2).json).inputs;
  const changed = inputs2.files.filter((f: any, i: number) => f.sha256 !== inputs1.files[i].sha256).map((f: any) => `${f.log}/${f.name}`);
  assert.deepEqual(changed, ["guards/events.jsonl"], "pi-economics: a changed byte does not change exactly its entry");
  // the md's last section is the manifest
  const md = reportOf(dir, out2).md.split("\n## ").pop();
  assert.ok(md!.startsWith("Inputs\n"), "pi-economics: the md does not end with ## Inputs");
});

test("inputs scalars (sched REP-5): version = token-meter's package.json, asOf = the end of --until's day, since and until echoed, generated first", () => {
  const dir = agentDir(), out = join(dir, "r");
  const r = run(["--agent-dir", dir, "--out", out, "--since", "2026-10-01", "--until", "2026-10-31"]);
  assert.equal(r.status, 0, r.stderr);
  const j = JSON.parse(reportOf(dir, out).json);
  const pkg = JSON.parse(readFileSync(join(dirname(fileURLToPath(import.meta.url)), "..", "package.json"), "utf8"));
  assert.deepEqual(j.inputs.version, pkg.version, "pi-economics: inputs.version is not the package version");
  assert.equal(j.inputs.asOf, "2026-10-31T23:59:59.999Z", "pi-economics: asOf is not the end of --until's day");
  assert.equal(j.inputs.since, "2026-10-01");
  assert.equal(j.inputs.until, "2026-10-31");
  assert.deepEqual(Object.keys(j).slice(0, 2), ["generated", "inputs"], "pi-economics: key order");
});

test("inputs repos (sched REP-4 d): one entry per found repository, named by its settings index or --repo number; no path anywhere", () => {
  const r = repo([["a.txt", "1\n"]]);
  commit(r, "a.txt", "2\n");
  const dir = agentDir(), out = join(dir, "r"), missing = join(scratch(), "missing");
  mkdirSync(join(dir, "token-meter"));
  writeFileSync(join(dir, "token-meter", "settings.json"), JSON.stringify({ repos: ["rel/x", r] }));
  const res = run(["--agent-dir", dir, "--out", out, "--repo", missing]);
  assert.equal(res.status, 0, res.stderr);
  const text = reportOf(dir, out).json, repos = JSON.parse(text).inputs.repos;
  assert.deepEqual(repos.map((x: any) => x.name), ["repos[1]"], "pi-economics: the entry names");
  assert.equal(repos[0].repoId, repoIdOf(r));
  assert.equal(repos[0].head, git(r, "rev-parse", "HEAD").trim(), "pi-economics: head");
  assert.match(repos[0].refs, /^[0-9a-f]{64}$/);
  assert.ok(!text.includes(r) && !text.includes(missing), "pi-economics: a repository path is in the report");
});

test("two runs (sched REP-7): the same arguments on the same inputs give JSON and md equal but for the generated instant", () => {
  const r = repo([["a.txt", "1\n"]]);
  commit(r, "a.txt", "2\n");
  const dir = mergedWorld(r);
  const runOnce = (out: string) => {
    const res = run(["--agent-dir", dir, "--out", out, "--until", "2026-10-31", "--repo", r]);
    assert.equal(res.status, 0, res.stderr);
    const names = readdirSync(out);
    const jsonName = names.find((f) => f.endsWith(".json"))!, mdName = names.find((f) => f.endsWith(".md"))!;
    const json = readFileSync(join(out, jsonName), "utf8"), md = readFileSync(join(out, mdName), "utf8");
    return { json, md, generated: JSON.parse(json).generated as string };
  };
  const a = runOnce(join(dir, "o1"));
  const b = runOnce(join(dir, "o2"));
  // the generated line of the JSON, and the header line holding the same instant in the md (found by its text, not pinned)
  const stripJson = (s: string) => s.split("\n").filter((l) => !l.startsWith('  "generated": ')).join("\n");
  const stripMd = (s: string, g: string) => s.split("\n").filter((l) => !l.includes(g)).join("\n");
  assert.equal(stripJson(a.json), stripJson(b.json), "pi-economics: the JSON differs beyond the generated line");
  assert.equal(stripMd(a.md, a.generated), stripMd(b.md, b.generated), "pi-economics: the md differs beyond the generated line");
  assert.ok(a.md.includes("## Inputs"), "pi-economics: no ## Inputs section");
});

test("an unreadable log file exits 1 with a stderr message naming it (review m1; base aborted with an fs error)", { skip: process.getuid?.() === 0 }, () => {
  const dir = agentDir(), out = join(dir, "r");
  const file = join(dir, "meter", "2026-10.jsonl");
  chmodSync(file, 0o000);
  try {
    const r = run(["--agent-dir", dir, "--out", out]);
    assert.equal(r.status, 1, "pi-economics: an unreadable log did not exit 1");
    assert.ok(r.stderr.includes("pi-analyse: meter/2026-10.jsonl unreadable"), `pi-economics: no stderr line: ${r.stderr}`);
    assert.ok(!existsSync(out) || readdirSync(out).length === 0, "pi-economics: a report was written from partial data");
  } finally {
    chmodSync(file, 0o600);
  }
});
