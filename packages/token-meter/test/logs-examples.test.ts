// Local mode L8.T2 (plan D58): LOGS.md shows one example line per outcome event task-router's local mode added, in one
// fenced `jsonl` block under a fixed heading; every line passes the data contract, so the examples cannot drift from it.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { check, renderProblems } from "../core/contract.ts";
import { KEYS } from "../core/line.ts";
import { leversLine, serializeLevers } from "../core/levers.ts";
import { LEVER_IDS } from "../core/effective-settings.ts";
import { toQuotaWaitLine } from "../core/quota-wait.ts";
import { toDecisionLine } from "../core/warming-decision.ts";

const HEADING = "### Examples: task-router local mode";
/** The events the examples cover, one line each; a ticket `spawn` counts as its own kind. */
const KINDS = ["force", "gatebypass", "hint", "merge", "plan", "review", "spawn+ticket"];

/** The lines of the first ```jsonl block after `heading`, before the next heading; undefined when there is none. */
function exampleBlock(md: string, heading: string): string[] | undefined {
  const ls = md.split("\n"), at = ls.indexOf(heading);
  if (at < 0) return undefined;
  for (let i = at + 1; i < ls.length && !/^#{1,6} /.test(ls[i]!); i++) {
    if (ls[i] !== "```jsonl") continue;
    const end = ls.indexOf("```", i + 1);
    return end < 0 ? undefined : ls.slice(i + 1, end).filter((l) => l.trim() !== "");
  }
  return undefined;
}

const md = readFileSync(new URL("../LOGS.md", import.meta.url), "utf8");

test("exampleBlock: the jsonl block under the heading, none without the heading or past the next heading", () => {
  const doc = ["# T", HEADING, "", "text", "```jsonl", '{"a":1}', "", '{"b":2}', "```", "## Next", "```jsonl", "{}", "```"].join("\n");
  assert.deepEqual(exampleBlock(doc, HEADING), ['{"a":1}', '{"b":2}']);
  assert.equal(exampleBlock(doc.replace(HEADING, "### Other"), HEADING), undefined);
  assert.equal(exampleBlock([HEADING, "## Next", "```jsonl", "{}", "```"].join("\n"), HEADING), undefined);
});

test("LOGS.md: one example line per local-mode event, each passing the contract", () => {
  const block = exampleBlock(md, HEADING);
  assert.ok(block, `LOGS.md: no \`\`\`jsonl block under "${HEADING}"`);
  const lines = block.map((l, i) => {
    try { return JSON.parse(l); } catch { assert.fail(`example line ${i + 1} is no JSON: ${l}`); }
  });
  const kinds = lines.map((l) => (l.event === "spawn" && "ticket" in l ? "spawn+ticket" : l.event)).sort();
  assert.deepEqual(kinds, KINDS);
  const ps = check({ meter: [], outcomes: lines, assignments: [], guards: [] } as Parameters<typeof check>[0]);
  assert.deepEqual(ps, [], renderProblems(ps));
});

// M3a T3a.11: the meter line v2 section shows lines as the v2 writer writes them; each passes the contract, carries only
// keys the writer emits, and together they show every v2 field, a native retry and a warming line without retries.
const V2_HEADING = "### Meter line v2";
const V2_FIELDS = ["billing", "cacheWrite1h", "durationMs", "ttftMs", "errorKind", "retries", "retryWaitMs", "systemHash"];

test("LOGS.md: meter line v2 examples, each a v3 line the writer could write, passing the contract", () => {
  const block = exampleBlock(md, V2_HEADING);
  assert.ok(block, `LOGS.md: no \`\`\`jsonl block under "${V2_HEADING}"`);
  const lines = block.map((l, i) => {
    try { return JSON.parse(l); } catch { assert.fail(`example line ${i + 1} is no JSON: ${l}`); }
  });
  const keys = new Set<string>(KEYS);
  for (const [i, l] of lines.entries()) {
    assert.equal(l.v, 3, `example line ${i + 1}: v`);
    for (const k of Object.keys(l)) assert.ok(keys.has(k), `example line ${i + 1}: ${k} is no meter key`);
  }
  for (const f of V2_FIELDS) assert.ok(lines.some((l) => f in l), `no example line shows ${f}`);
  assert.ok(lines.some((l) => l.retries >= 1 && l.retryWaitMs > 0), "no native retry");
  assert.ok(lines.some((l) => l.kind === "warming" && !("retries" in l)), "no warming line without retries");
  const ps = check({ meter: lines, outcomes: [], assignments: [], guards: [] } as Parameters<typeof check>[0]);
  assert.deepEqual(ps, [], renderProblems(ps));
});

// M3b T3b.12: levers and compaction lines, as the writer writes them (the levers builder reproduces each byte for byte), each
// passing the contract; together the levers examples show every source and read-back, a child and infinite-context.
const parsed = (heading: string): any[] => {
  const block = exampleBlock(md, heading);
  assert.ok(block, `LOGS.md: no \`\`\`jsonl block under "${heading}"`);
  return block.map((l, i) => {
    try { return JSON.parse(l); } catch { assert.fail(`${heading}: example line ${i + 1} is no JSON: ${l}`); }
  });
};
const passes = (meter: any[]) => {
  const ps = check({ meter, outcomes: [], assignments: [], guards: [] } as Parameters<typeof check>[0]);
  assert.deepEqual(ps, [], renderProblems(ps));
};

// M5b.2: the levers of the experiments engine's add-ons (packages/experiments/addons/cache-lifecycle.ts).
const ADDON_IDS = ["cache-lifecycle.warmPolicy", "cache-lifecycle.mainCacheTtl", "cache-lifecycle.maskOnCold"];
// M7b: a data-only kind that sets pi itself (control tier); a child's line omits it, like mainCacheTtl (review F4).
const PI_CONTROL_IDS = ["pi.thinkingLevel", "infinite-context.nudgeAtTokens"];

test("LOGS.md: levers line examples, each one the builder writes byte for byte, passing the contract", () => {
  const heading = "### Levers lines";
  const block = exampleBlock(md, heading)!;
  const lines = parsed(heading);
  for (const [i, l] of lines.entries()) {
    const { v, kind, ...base } = l;
    assert.deepEqual([v, kind], [2, "levers"], `example line ${i + 1}`);
    assert.equal(serializeLevers(leversLine(base)), block[i] + "\n", `example line ${i + 1} is not what the writer writes`);
    for (const id of Object.keys(l.levers)) assert.ok(LEVER_IDS.includes(id) || ADDON_IDS.includes(id) || PI_CONTROL_IDS.includes(id), `example line ${i + 1}: ${id} is no lever the observer or the engine's add-ons write`);
  }
  const states = lines.flatMap((l) => Object.values(l.levers) as any[]);
  for (const s of ["pe", "ext", "fixed"]) assert.ok(states.some((x) => x.s === s), `no lever with source ${s}`);
  for (const rb of ["confirmed", "refused", "unverified"]) assert.ok(states.some((x) => x.rb === rb), `no lever read back ${rb}`);
  assert.ok(lines.some((l) => typeof l.parentSessionId === "string" && l.eligible === false), "no child line");
  assert.ok(lines.some((l) => l.levers["pi.compaction.enabled"]?.s === "ext"), "no infinite-context line");
  assert.ok(lines.some((l) => l.levers["infinite-context.nudgeAtTokens"]?.s === "ext" && !("rb" in l.levers["infinite-context.nudgeAtTokens"])), "no line with infinite-context's own draw (ext, no read-back)");
  for (const id of ADDON_IDS) assert.ok(lines.some((l) => l.levers[id]?.tier === "replace"), `no line with the engine's ${id}`);
  assert.ok(states.some((x) => typeof x.v === "string" && /^[0-9]/.test(x.v)), "no level name starting with a digit");
  assert.ok(lines.some((l) => l.levers["pi.thinkingLevel"]?.tier === "control" && l.levers["pi.thinkingLevel"].rb === "refused"), "no main line with pi.thinkingLevel clamped (refused, control tier)");
  assert.ok(lines.filter((l) => typeof l.parentSessionId === "string").every((l) => l.levers["cache-lifecycle.mainCacheTtl"] === undefined && l.levers["pi.thinkingLevel"] === undefined), "a child's line carries no main-only lever (review F4)");
  passes(lines);
});

// M5b.2: where the engine's states come from, when they change the line, and how an in-memory child finds its parent.
test("LOGS.md: the Levers lines describe the engine's add-ons, read-back changes and the internal channel (M5b.2)", () => {
  const levers = md.slice(md.indexOf("### Levers lines"), md.indexOf("## task-router/"));
  for (const s of ["`pi-economics:levers:v1`", "read-back", "may start with a digit", "in-memory child", "drops an engine state", "a UI is never a child", "whatever the earlier prompts showed"]) assert.ok(levers.includes(s), `Levers lines: ${s}`);
  assert.ok(!levers.includes("will write"), "Levers lines: the add-ons' line is still announced as future");
  assert.ok(!md.includes("__piExperimentsApi"), "LOGS.md names the removed global");
  const keys = md.slice(md.indexOf("- **Join keys**"), md.indexOf("- **Contract copy**"));
  assert.ok(keys.includes("root assignment") && keys.includes("since M5b.2"), "Join keys: a spawn's arm is joined from its root assignment since M5b.2");
});

test("LOGS.md: compaction line examples, v3 meter lines of kind compaction without timing or retries, passing the contract", () => {
  const lines = parsed("### Compaction lines");
  const keys = new Set<string>(KEYS);
  assert.ok(lines.length > 0);
  for (const [i, l] of lines.entries()) {
    assert.deepEqual([l.v, l.kind], [3, "compaction"], `example line ${i + 1}`);
    for (const k of Object.keys(l)) assert.ok(keys.has(k), `example line ${i + 1}: ${k} is no meter key`);
    for (const k of ["durationMs", "ttftMs", "retries", "retryWaitMs"]) assert.ok(!(k in l), `example line ${i + 1}: ${k} is never measured for a compaction`);
  }
  passes(lines);
});

// QW5.T8: the quota-wait lines of design §6.3, each the one the meter writes byte for byte from its event (start, end, skip).
test("LOGS.md: quota-wait line examples, each one the meter writes byte for byte, passing the contract", () => {
  const block = exampleBlock(md, "### Quota-wait lines");
  assert.ok(block, "pi-economics: LOGS.md has no ```jsonl block under \"### Quota-wait lines\"");
  const lines = parsed("### Quota-wait lines");
  assert.deepEqual(lines.map((l) => l.phase), ["start", "end", "skip"], "pi-economics: one example per phase");
  for (const [i, l] of lines.entries()) {
    const { kind: _k, phase, billing, parentSessionId, arm, design, ...rest } = l;
    const joins = { ...(parentSessionId ? { parentSessionId } : {}), ...(arm ? { arm } : {}), ...(design ? { design } : {}) };
    const written = toQuotaWaitLine({ ...rest, type: phase }, joins, () => billing);
    assert.equal(JSON.stringify(written), block[i], `pi-economics: quota-wait example ${i + 1} is not what the meter writes`);
  }
  passes(lines);
});

// CW.T23: the warming-decision lines, each the one the meter writes byte for byte from cache-lifecycle's payload.
test("LOGS.md: warming-decision line examples, each one the meter writes byte for byte, passing the contract", () => {
  const block = exampleBlock(md, "### Warming decision lines");
  assert.ok(block, "pi-economics: LOGS.md has no ```jsonl block under \"### Warming decision lines\"");
  const lines = parsed("### Warming decision lines");
  assert.deepEqual(lines.map((l) => l.reason), ["running-children", "retention-1h-idle"], "pi-economics: a warm and the 1 h idle stop");
  for (const [i, l] of lines.entries()) {
    const { v: _v, ts, kind: _k, parentSessionId, arm, design, ...payload } = l;
    const joins = { ...(parentSessionId ? { parentSessionId } : {}), ...(arm ? { arm } : {}), ...(design ? { design } : {}) };
    const written = toDecisionLine(payload, joins, new Date(ts));
    assert.equal(JSON.stringify(written), block[i], `pi-economics: warming-decision example ${i + 1} is not what the meter writes`);
  }
  passes(lines);
});

// CW review M2: pi-analyse skips an unparsable meter line; the warming recipes must too (`jq -s` aborts on one, a plain
// filter stops there): every jq call that reads the meter reads raw lines (-R) and parses each with fromjson?.
test("LOGS.md: the warming jq recipes skip unparsable meter lines (-R, fromjson?)", () => {
  const ls = md.split("\n").map((l) => l.replace(/^`/, ""));
  // A call names the kind on its line, or is the resume recipe (its program starts on the next line).
  const warming = ls.filter((l, i) => l.startsWith("jq ") && (l.includes("warming-decision") || ls[i + 1]?.startsWith("  def sec:")));
  assert.equal(warming.length, 4, "pi-economics: the four warming recipes (first decision day, lines, reasons, resume bands)");
  for (const l of warming) assert.ok(/^jq -R /.test(l) && l.includes("fromjson?"), `pi-economics: recipe without -R and fromjson?: ${l}`);
});

test("LOGS.md: the cache-miss causes and the Levers section are described", () => {
  const cache = md.slice(md.indexOf("### Analysis: cache misses"), md.indexOf("## Data contract"));
  for (const c of ["ttl", "fold", "model", "prefix", "other"]) assert.ok(cache.includes(`\`${c}\` —`), `cause ${c} not described`);
  assert.ok(cache.includes("durationMs"), "the gap from send to send (ts − durationMs) not described");
  assert.ok(md.includes("- **Levers**"), "no Levers bullet in the Analysis section");
});

// M3b review F3, F5, F11: the levers' and the hash's known limits are stated where a reader of the raw lines looks.
test("LOGS.md: the limits of systemHash, pi.defaultThinkingLevel and the infinite-context evidence are stated", () => {
  const row = md.split("\n").find((l) => l.startsWith("| `systemHash` |")) ?? "";
  for (const s of ["mid-conversation", "forceSystemPrompt"]) assert.ok(row.includes(s), `systemHash row: ${s}`);
  const levers = md.slice(md.indexOf("### Levers lines"), md.indexOf("## task-router/"));
  for (const s of ["configured default", "`effort`", "resumed in a pi\nwithout infinite-context"]) assert.ok(levers.includes(s), `Levers lines: ${s}`);
  assert.ok(md.slice(md.indexOf("### Compaction lines"), md.indexOf("### Levers lines")).includes("virtual model"), "Compaction lines: virtual model");
});

// M4: the "Analysis: budget" section shows a capped quota window as lines; they pass the contract and give the numbers the section states.
const BUDGET_HEADING = "### Analysis: budget";

test("LOGS.md: the budget example lines pass the contract and give the window the section describes (peak 100, 3.5 h to cap, 1.5 h lockout, one 429)", async () => {
  const block = exampleBlock(md, BUDGET_HEADING);
  assert.ok(block, `LOGS.md: no \`\`\`jsonl block under "${BUDGET_HEADING}"`);
  const lines = block.map((l, i) => {
    try { return JSON.parse(l); } catch { assert.fail(`example line ${i + 1} is no JSON: ${l}`); }
  });
  const ps = check({ meter: lines, outcomes: [], assignments: [], guards: [] } as Parameters<typeof check>[0]);
  assert.deepEqual(ps, [], renderProblems(ps));
  const { windowsOf } = await import("../core/analyse/budget.ts");
  const w = windowsOf(lines, {}).find((x) => x.kind === "5h")!;
  assert.deepEqual([w.peak, w.timeToCapMs, w.lockoutMs, w.r429, w.requests], [100, 3.5 * 3_600_000, 1.5 * 3_600_000, 1, 2]);
  for (const term of ["cash $", "API-eq $", "est. points", "R²", "$/point", "not observable", "NNLS", "in whole percent"]) assert.ok(md.includes(term), `LOGS.md does not explain ${term}`);
});

// M5b.1 T5b1.9: the experiments engine's assignments v2 (design §5.4), one example per kind of row, each passing the contract.
test("LOGS.md: assignments v2 examples (eligible, ineligible with and without a stratum), each passing the contract", () => {
  const rows = parsed("### Assignments v2");
  for (const [i, r] of rows.entries()) assert.equal(r.v, 2, `example row ${i + 1}: v`);
  const eligible = rows.filter((r) => r.eligible === true);
  assert.ok(eligible.length > 0, "no eligible row");
  assert.ok(rows.some((r) => r.eligible === false && typeof r.stratum === "string"), "no ineligible row with a stratum (mode off)");
  assert.ok(rows.some((r) => r.eligible === false && !("stratum" in r)), "no ineligible row without a stratum (no stratum matched)");
  assert.ok(rows.some((r) => r.eligible === false && typeof r.reason === "string"), "no ineligible row with a reason (a gating lever had no feasible level)");
  for (const r of eligible) {
    assert.equal(Object.keys(r.factors).length, r.arm.length, `${r.sessionId}: one bit of the arm per factor`);
    assert.match(r.design, /^[0-9a-f]{12}$/, `${r.sessionId}: a design id`);
  }
  const ps = check({ meter: [], outcomes: [], assignments: rows, guards: [] } as Parameters<typeof check>[0]);
  assert.deepEqual(ps, [], renderProblems(ps));
});

// Review m4 (M5b.1): a child's `eligible` differs by log: on the internal channel it is its root unit's, on a levers
// line it says the child is no unit of its own.
test("LOGS.md: a child's eligible (channel: the root unit's; levers line: false, no unit of its own)", () => {
  const v2 = md.slice(md.indexOf("### Assignments v2"), md.indexOf("## guards/events.jsonl"));
  assert.ok(v2.includes("a child's `Assigned.eligible` is its root unit's"), "Assignments v2: a child's Assigned.eligible");
  const levers = md.slice(md.indexOf("### Levers lines"), md.indexOf("### Levers lines") + 6000);
  assert.ok(levers.includes("a child is no unit of its own: `false`"), "Levers lines: a child's eligible");
});

// PE-1 (task-router 0.3.0): outcome log v2 as the router writes it: a cloud-first session drawn into E0's cloud-only arm, a
// session outside E0 (no localMembers, no arms), a resume's repeat of a session line, a spawn without `arm` and a merge with
// what a revert needs; every line at v 2 and passing the contract.
test("LOGS.md: outcome log v2 examples, v 2 lines the router writes, passing the contract", () => {
  const lines = parsed("### Examples: outcome log v2");
  assert.ok(lines.every((l) => l.v === 2), "every example line is at v 2");
  const sessions = lines.filter((l) => l.event === "session");
  assert.ok(sessions.some((l) => l.localMembers === "off" && JSON.stringify(l.arms) === '["E0=cloud-only"]'), "no session line in E0's cloud-only arm");
  assert.ok(sessions.some((l) => !("localMembers" in l) && !("arms" in l)), "no session line outside E0");
  assert.ok(sessions.some((l, i) => sessions.findIndex((x) => x.taskId === l.taskId) !== i), "no repeated session line (a resume)");
  assert.ok(lines.some((l) => l.event === "spawn" && !("arm" in l)), "no spawn without arm");
  assert.ok(lines.some((l) => l.event === "merge" && ["base", "target", "repo", "repoId"].every((k) => k in l)), "no merge line with base, target, repo, repoId");
  const ps = check({ meter: [], outcomes: lines, assignments: [], guards: [] } as Parameters<typeof check>[0]);
  assert.deepEqual(ps, [], renderProblems(ps));
});

// PE-2 (router 0.4.0): one line per event 0.4.0 added (`profile`, `node`, `split`, `crossing`) and a review and a merge of the
// local-first gate with its fields and the main session's `sessionId`; every line at v 2 and passing the contract.
test("LOGS.md: outcome log v2 examples of task-router 0.4.0, one line per event it added and a local-first review and merge, passing the contract", () => {
  const lines = parsed("### Examples: outcome log v2, task-router 0.4.0");
  assert.ok(lines.every((l) => l.v === 2), "every example line is at v 2");
  assert.deepEqual(lines.map((l) => l.event).sort(), ["crossing", "merge", "node", "profile", "review", "split"]);
  const review = lines.find((l) => l.event === "review"), merge = lines.find((l) => l.event === "merge");
  assert.ok(Array.isArray(review.classBy) && Array.isArray(merge.classBy), "classBy is a string[] (ARRAY_FIELDS_V2)");
  assert.ok(lines.filter((l) => l.event !== "profile").every((l) => typeof l.sessionId === "string"), "the main session's id on every line but profile's");
  const ps = check({ meter: [], outcomes: lines, assignments: [], guards: [] } as Parameters<typeof check>[0]);
  assert.deepEqual(ps, [], renderProblems(ps));
});

// PE-3 (router 0.5.0): the router's E0 v2 example (a session with its share, a triggered spawn drawn cloud-only, a spawn
// that was not triggered, a refuse line in its arm) and one line each for lqueue, contact, ladder, quota and mqueue; the
// contact's model and the mqueue's branch are "" (D18: the writer's defaults); every line at v 2 and passing the contract.
test("LOGS.md: outcome log v2 examples of task-router 0.5.0, one line per event it added and an E0 v2 session, triggered spawn and refuse line, passing the contract", () => {
  const lines = parsed("### Examples: outcome log v2, task-router 0.5.0");
  assert.ok(lines.every((l) => l.v === 2), "every example line is at v 2");
  for (const e of ["refuse", "lqueue", "contact", "ladder", "quota", "mqueue"]) {
    assert.equal(lines.filter((l) => l.event === e).length, 1, `pi-economics: not one ${e} example line`);
  }
  assert.ok(lines.some((l) => l.event === "session" && typeof l.cloudOnlyShare === "number" && !("localMembers" in l) && !("arms" in l)),
    "pi-economics: no E0 v2 session line (cloudOnlyShare, no localMembers, no arms)");
  const e0b = (l: any) => Array.isArray(l.arms) && l.arms.some((a: string) => a.startsWith("E0b="));
  assert.ok(lines.some((l) => l.event === "spawn" && l.triggered === true && e0b(l)), "pi-economics: no triggered spawn with an E0b arm");
  assert.ok(lines.some((l) => l.event === "spawn" && l.triggered === false && !("arms" in l)), "pi-economics: no spawn that was not triggered");
  const refuse = lines.find((l) => l.event === "refuse");
  assert.ok(e0b(refuse) && !("parentSessionId" in refuse) && !("workerTier" in refuse), "pi-economics: the refuse line has no E0b arm or has a child");
  assert.equal(lines.find((l) => l.event === "contact").model, "", "pi-economics: the contact example's model is not \"\" (D18)");
  assert.equal(lines.find((l) => l.event === "mqueue").branch, "", "pi-economics: the mqueue example's branch is not \"\" (D18)");
  const ps = check({ meter: [], outcomes: lines, assignments: [], guards: [] } as Parameters<typeof check>[0]);
  assert.deepEqual(ps, [], renderProblems(ps));
});

// qf (router 0.9.0): a spawn names the member its kind prefers (`preferred`, a string, post-treatment under E0); the example is one
// spawn that kept the preference and one whose preference lost (its server busy: `preferred` ≠ `workerMember`).
test("LOGS.md: outcome log v2 examples of task-router 0.9.0, spawns with preferred, passing the contract", () => {
  const lines = parsed("### Examples: outcome log v2, task-router 0.9.0");
  assert.ok(lines.length > 0 && lines.every((l) => l.v === 2 && l.event === "spawn" && typeof l.preferred === "string"), "pi-economics: not every 0.9.0 example is a v2 spawn with preferred");
  assert.ok(lines.some((l) => l.preferred === l.workerMember) && lines.some((l) => l.preferred !== l.workerMember), "pi-economics: the 0.9.0 examples show neither a kept nor a lost preference");
  const ps = check({ meter: [], outcomes: lines, assignments: [], guards: [] } as Parameters<typeof check>[0]);
  assert.deepEqual(ps, [], renderProblems(ps));
  const bad = check({ meter: [], outcomes: lines.map((l) => ({ ...l, preferred: true })), assignments: [], guards: [] } as Parameters<typeof check>[0]);
  assert.ok(bad.length > 0, "pi-economics: preferred: true passes the contract");
});
