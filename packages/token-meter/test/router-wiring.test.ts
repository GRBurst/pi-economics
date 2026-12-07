// PA1-10 wiring: `analyse(logs).routerArms` assembles the router sections from the logs: snapshots and the parent-link tree from the whole
// log, costs and tasks from the period (a session begun before `since` is a unit), E1 from the whole meter plus the period.
import { test } from "node:test";
import assert from "node:assert/strict";
import { analyse, renderRouterArms, type Logs } from "../core/analyse.ts";
import { type Plans } from "../core/plans.ts";
import { iso, MIN, T0, turn } from "./world.ts";
import { plainViolations } from "./plain.ts";
import { type Clone, type RepoHistory } from "../core/analyse/reverts.ts";
import { attempt, DAY, merged as mergedLine, repos as e17Repos, sha, shadow as shadowLine, unitLines } from "./e17-kit.ts";

const plans: Plans = { loc: { billing: "local", windows: [], rate: { amount: 1, currency: "USD", per: "hour" } } };
const at = (m: number) => iso(T0 + m * MIN);
const session = (id: string, m: number, arms: string[], extra: Record<string, unknown> = {}) =>
  ({ v: 2, ts: at(m), event: "session", taskId: id, profile: "cloud-first", mainModel: "m", startSet: false, routerVersion: "0.3.0", arms, ...extra });
const spawn = (taskId: string, sessionId: string, parent: string, m: number, extra: Record<string, unknown> = {}) =>
  ({ v: 2, ts: at(m), event: "spawn", taskId, cardHash: "h", kind: "implement", workerTier: "qwen", workerEffort: "high", base: "qwen", importance: "normal", reasons: [], sessionId, parentSessionId: parent, ...extra });
const verdict = (taskId: string, m: number) => ({ v: 1, ts: at(m), event: "verdict", taskId, verdict: "accepted", note: "" });
const local = (id: string, m: number, o: Record<string, unknown> = {}) => turn(id, T0 + m * MIN, { provider: "loc", model: "q", costUsd: 0, input: 4000, durationMs: MIN, ...o });

/** Two E0 sessions per arm (one begun on 2026-10-01, before the period), a local-first E2 session with a forced child, a session whose lines disagree on arms. */
function logs(): Logs {
  const early = iso(Date.parse("2026-10-01T10:00:00Z"));
  const outcomes = [
    { ...session("co1", 0, ["E0=cloud-only"], { localMembers: "off" }), ts: early }, session("co2", 1, ["E0=cloud-only"], { localMembers: "off" }),
    session("au1", 2, ["E0=as-used"], { localMembers: "on" }), session("au2", 3, ["E0=as-used"], { localMembers: "on" }),
    session("lf", 4, ["E2=small"], { profile: "local-first" }),
    session("dis", 5, ["E0=as-used"], { localMembers: "on" }), session("dis", 6, ["E0=cloud-only"], { localMembers: "off" }),
    spawn("t1", "k1", "lf", 10), verdict("t1", 20), spawn("tf", "kf", "lf", 11, { forced: true }),
  ];
  const meter = [
    turn("co1", T0, { costUsd: 4 }), turn("co2", T0 + MIN, { costUsd: 6 }), turn("au1", T0 + 2 * MIN, { costUsd: 2 }), turn("au2", T0 + 3 * MIN, { costUsd: 3 }),
    turn("lf", T0 + 4 * MIN, { costUsd: 1 }), turn("k1", T0 + 10 * MIN, { costUsd: 0.5, parentSessionId: "lf" }), turn("kf", T0 + 11 * MIN, { costUsd: 7, parentSessionId: "lf" }),
    turn("dis", T0 + 5 * MIN, { costUsd: 9 }),
    local("lf", 30), local("au1", 40, { input: 8000 }), { ...local("au2", -60 * 24 * 3), input: 100 }, // a local request three days before the period
  ];
  return { meter, outcomes, assignments: [{ ts: at(4), sessionId: "lf", arm: "+--", design: "v4", mode: "explore", flags: {} }], guards: [], plans, e1SplitAt: "2026-10-05T10:35:00Z" };
}
const period = { since: "2026-10-05" };

test("routerArms: the four sections and what was left out come from the logs of the period", () => {
  const r = analyse(logs(), period).routerArms;
  const [st] = r.e0.strata;
  assert.deepEqual(st.rows.map((x) => [x.arm, x.sessions]), [["cloud-only", 2], ["as-used", 2]], "dis is left out, co1 (begun before `since`) is a unit");
  assert.equal(st.rows[0].perSession.mean, 5, "co1's cost is the period's: its one request is on 10-05 (4) and co2's is 6");
  assert.deepEqual(r.factors.tables.map((t) => [t.factor, t.stratum]), [["E2", "local-first"]]);
  assert.deepEqual(r.leftOut, { armsDisagree: 1, forced: 1, forcedCost: 7, malformedArms: 0, malformedSpawnArms: 0 });
  assert.deepEqual(r.overlap.map((o) => [o.arm, o.design, o.designArm]), [["E2=small", "v4", "+--"]]);
});

test("routerArms: E1 reads the whole meter (the predecessor of a period's first request may be before it) and the e1SplitAt of the logs", () => {
  const { e1 } = analyse(logs(), period).routerArms;
  assert.equal(e1.splitAt, "2026-10-05T10:35:00Z");
  assert.deepEqual(e1.cells.map((c) => [c.period, c.followsOther, c.requests]), [["before", true, 1], ["after", true, 1]], "lf (+30 min, before the split) follows au2 whose request is three days before the period; au1 (+40 min) follows lf");
});

test("routerArms: a session begun before `since` is a unit only with a request or session line in the period; snapshots stay from the whole log", () => {
  const all = logs();
  all.meter = all.meter.filter((l) => l.sessionId !== "co1");
  const rows = analyse(all, period).routerArms.e0.strata[0].rows;
  assert.equal(rows[0].sessions, 1, "co1's session line is before the period and it has no request in it");
});

test("routerArms: the overlap counts the period's sessions only, like every other table (M5)", () => {
  const all = logs(), early = iso(Date.parse("2026-10-01T10:00:00Z"));
  all.outcomes.push({ ...session("old", 0, ["E2=large"], { profile: "local-first" }), ts: early });
  all.meter.push(turn("old", Date.parse(early), { costUsd: 1 }));
  all.assignments.push({ ts: early, sessionId: "old", arm: "+--", design: "v4", mode: "explore", flags: {} });
  assert.deepEqual(analyse(all, period).routerArms.overlap.map((o) => [o.arm, o.sessions]), [["E2=small", 1]], "old is active only before the period");
  assert.deepEqual(analyse(all).routerArms.overlap.map((o) => [o.arm, o.sessions]), [["E2=large", 1], ["E2=small", 1]]);
});

test("routerArms: the left-out forced spawns are those of sessions in some table, not of a local-mode session listing no factor", () => {
  const all = logs();
  all.outcomes.push(session("lm", 7, [], { profile: "local-mode" }), spawn("tl", "kl", "lm", 12, { forced: true }));
  all.meter.push(turn("lm", T0 + 7 * MIN, { costUsd: 1 }), turn("kl", T0 + 12 * MIN, { costUsd: 5, parentSessionId: "lm" }));
  assert.deepEqual([analyse(all, period).routerArms.leftOut.forced, analyse(all, period).routerArms.leftOut.forcedCost], [1, 7]);
});

test("routerArms: malformed arms entries are counted on session lines (snapshots) and on the period's spawn lines", () => {
  const all = logs();
  all.outcomes.push(spawn("t9", "k9", "lf", 12, { arms: ["E13", "E13=16k", "=x"] }));
  assert.deepEqual([analyse(all, period).routerArms.leftOut.malformedArms, analyse(all, period).routerArms.leftOut.malformedSpawnArms], [0, 2]);
});

test("routerArms: a session whose routing profile switched (profile lines) is reported with its profiles and stays in the stratum of its session line", () => {
  const all = logs(), prof = (id: string, m: number, from: string, to: string) => ({ v: 2, ts: at(m), event: "profile", taskId: id, from, to, by: "command" });
  all.outcomes.push(prof("lf", 21, "local-first", "cloud-first"), prof("au1", 5, "cloud-first", "local-first"), prof("lf", 20, "cloud-first", "local-first"), prof("idle", 22, "cloud-first", "local-first"), { ...prof("au2", 23, "a", "b"), taskId: "" });
  const r = analyse(all, period).routerArms;
  assert.deepEqual(r.switched, [{ session: "au1", profiles: ["cloud-first", "local-first"] }, { session: "lf", profiles: ["cloud-first", "local-first", "cloud-first"] }], "the sessions of the tables, by id; a line's from then every to, in ts order");
  assert.deepEqual(r.e0.strata.map((x) => x.stratum), ["cloud-first"], "au1 stays in its start stratum");
  assert.deepEqual(analyse(logs(), period).routerArms.switched, []);
});

test("routerArms: no log is empty sections, not an error", () => {
  const r = analyse({ meter: [], outcomes: [], assignments: [], guards: [] }).routerArms;
  assert.deepEqual([r.e0.strata, r.factors.tables, r.factors.notAnalysed, r.e1.cells, r.overlap], [[], [], [], [], []]);
  assert.deepEqual(r.leftOut, { armsDisagree: 0, forced: 0, forcedCost: 0, malformedArms: 0, malformedSpawnArms: 0 });
});

test("routerArms (P-g): the section is plain data: objects, arrays, strings, numbers, booleans, undefined", () => {
  const r = analyse(logs(), period).routerArms;
  assert.ok(r, "the section exists");
  assert.deepEqual(plainViolations(r), []);
  assert.deepEqual(plainViolations({ a: new Map(), b: [() => 1], c: NaN, d: undefined }), ["$.a: Map", "$.b[0]: function"], "the walker sees what it must");
});

// --- PA2-8: `analyse(logs).routerQuality`
const BASE = "b0b0b0b", HEAD = "c1c1c1c1c1c1";
const rv = (id: string, m: number, extra: Record<string, unknown> = {}) => ({ v: 2, ts: at(m), event: "review", taskId: id, role: "merge", member: "opus", outcome: "approve", attempt: 1, durationMs: MIN, ...extra });
const mg = (branch: string, m: number, extra: Record<string, unknown> = {}) => ({ v: 2, ts: at(m), event: "merge", taskId: branch, outcome: "merged", base: BASE, commit: HEAD, target: "main", repo: "r", repoId: "rid", ...extra });
/** A clone that knows base..commit and holds a commit reverting it on day 1. */
const history: RepoHistory = {
  has: (id) => id === "rid",
  clones: (): Clone[] => [{
    range: (from, to) => (from === BASE && to === HEAD ? [{ sha: HEAD, committed: at(-60), body: "" }] : to === "refs/heads/main" ? [{ sha: "d".repeat(12), committed: iso(T0 + 86_400_000), body: `This reverts commit ${HEAD}.` }] : undefined),
    onBranch: () => true, patchId: () => undefined, rangeId: () => undefined,
  }],
};
function qualityLogs(): Logs {
  const l = logs();
  return { ...l, outcomes: [...l.outcomes,
    rv("rv-early", -60 * 24 * 3, { sessionId: "au1" }), rv("rv-1", 50, { sessionId: "au1" }), rv("rv-2", 51, { sessionId: "co1" }),
    mg("early", -60 * 24 * 3 + 1, { sessionId: "au1" }), mg("a", 52, { sessionId: "au1" }), mg("b", 53, { sessionId: "co1", commit: undefined })],
    repos: history, asOf: iso(T0 + 10 * 86_400_000) };
}

test("routerQuality: the period's reviews and merges, attributed through snapshots from the whole log, reverts from the history in the logs", () => {
  const q = analyse(qualityLogs(), period).routerQuality;
  assert.deepEqual([q.reviews[0].attempts, q.merges.branches], [2, 2], "the lines three days before the period are not counted");
  assert.deepEqual(q.byArm.map((a) => [a.arm, a.reviewRuns, a.branches]), [["E0=as-used", 1, 1], ["E0=cloud-only", 1, 1]], "co1's snapshot is before the period and still attributes");
  assert.deepEqual(q.reverts.byRepo.map((r) => [r.merged, r.reverted, r["no base"]]), [[2, 1, 1]]);
  assert.deepEqual([q.reverts.rate.k, q.reverts.rate.n], [1, 1]);
  assert.deepEqual([q.attribution.logged, q.attribution.none], [4, 0]);
});

test("routerQuality: a branch whose first request precedes the period is taken whole (not merged on its first request)", () => {
  const all = qualityLogs();
  all.outcomes.push(mg("a", -60 * 24 * 3 + 2, { sessionId: "au1", outcome: "revise" }));
  const m = analyse(all, period).routerQuality.merges;
  assert.deepEqual([m.branches, m.merged, m.firstMerged.k, m.requestsPerMerged], [2, 2, 1, 1.5]);
});

test("routerQuality: without repos every merged line is `repository not configured`; asOf absent leaves a window pending", () => {
  const all = qualityLogs();
  const { repos: _r, ...noRepos } = all;
  assert.deepEqual(analyse(noRepos, period).routerQuality.reverts.notMeasurable, { "no base": 1, "repository not configured": 1, "commits unknown": 0, "not on target": 0, unknown: 0 });
  const early = analyse({ ...all, asOf: undefined }, period).routerQuality.reverts.byRepo[0];
  assert.deepEqual([early.reverted, early.pending], [1, 0], "a revert found before the window closes is final, with or without asOf");
});

test("routerQuality.lfEvents (PE-3): router 0.5.0's local-first lines of the period, counted", () => {
  const l = qualityLogs(), contact = { v: 2, ts: at(54), event: "contact", taskId: "r.a", node: "r.a", kind: "review", shape: "bounded", member: "opus", model: "m",
    class: "standard", tier: "standard", round: 1, durationMs: MIN, outcome: "approve", sessionId: "au1" };
  const early = { ...contact, ts: at(-60 * 24 * 3) };
  const q = analyse({ ...l, outcomes: [...l.outcomes, early, contact] }, period).routerQuality;
  assert.deepEqual([q.lfEvents.sessions, q.lfEvents.contacts.n, q.lfEvents.contacts.byKind], [1, 1, { review: 1 }], "the line three days before the period is not counted");
});

test("routerQuality (P-g): plain data, no path; no log is empty sections", () => {
  assert.deepEqual(plainViolations(analyse(qualityLogs(), period).routerQuality), []);
  const q = analyse({ meter: [], outcomes: [], assignments: [], guards: [] }).routerQuality;
  assert.deepEqual([q.reviews, q.merges.byOutcome, q.reverts.byRepo, q.byArm], [[], [], [], []]);
});

test("routerArms (PE-3): an E0 v2 session's E0b spawn is in no factor table, its forced spawn is not left out of one, E0 is untouched; By arm has no E0b row", () => {
  const base = analyse(logs(), period), all = logs();
  all.outcomes.push(session("v2", 8, [], { routerVersion: "0.5.0", cloudOnlyShare: 0.5, arms: undefined }),
    spawn("tb", "kb", "v2", 13, { arms: ["E0b=cloud-only"], planned: "qwen-local", localUp: true, triggered: true, estTokens: 900 }), verdict("tb", 21),
    spawn("tg", "kg", "v2", 14, { forced: true }), rv("tb", 22, { role: "spot", of: "tb", sessionId: "rb", binding: false }));
  all.meter.push(turn("v2", T0 + 8 * MIN, { costUsd: 1 }), turn("kb", T0 + 13 * MIN, { costUsd: 2, parentSessionId: "v2" }),
    turn("kg", T0 + 14 * MIN, { costUsd: 3, parentSessionId: "v2" }));
  const a = analyse(all, period);
  assert.deepEqual([a.routerArms.leftOut.forced, a.routerArms.leftOut.forcedCost], [base.routerArms.leftOut.forced, base.routerArms.leftOut.forcedCost],
    "pi-economics: a session listing only E0b is in no factor table: its forced spawn is not left out of one");
  assert.ok(!a.routerArms.factors.tables.some((t) => t.factor === "E0b"), "pi-economics: E0b has no factor table");
  assert.deepEqual(a.routerArms.e0, base.routerArms.e0, "pi-economics: an E0 v2 session is outside E0, never a contradiction");
  assert.ok(!a.routerQuality.byArm.some((r) => r.arm.startsWith("E0b=")), "pi-economics: Router quality › By arm has no E0b row");
});

test("routerArms.e0v2 (PE-3): E0 v2's units of the period, rendered as `### E0b (triggered task chains)` after `### E0`, before `### Factors`", () => {
  const all = logs();
  all.outcomes.push(session("v2", 8, [], { routerVersion: "0.5.0", cloudOnlyShare: 0.5, arms: undefined }),
    spawn("tb", "kb", "v2", 13, { arms: ["E0b=cloud-only"], planned: "qwen-local", localUp: true, triggered: true, estTokens: 900 }), verdict("tb", 21),
    { v: 2, ts: at(15), event: "refuse", taskId: "tr", kind: "implement", importance: "normal", ability: "write", sessionId: "v2", reason: "no-member-up",
      planned: "qwen-local", localUp: true, triggered: true, estTokens: 400, arms: ["E0b=as-used"] });
  all.meter.push(turn("v2", T0 + 8 * MIN, { costUsd: 1 }), turn("kb", T0 + 13 * MIN, { costUsd: 2, parentSessionId: "v2" }));
  const r = analyse(all, period).routerArms;
  assert.deepEqual([r.e0v2.units, r.e0v2.gate, r.e0v2.refused], [2, { met: false, cloudOnly: 1, asUsed: 1 }, 1], "pi-economics: the period's E0b units");
  assert.deepEqual(r.e0v2.availability.map((a) => [a.routed, a.plannedLocal, a.triggered]), [[2, 2, 2]], "pi-economics: availability over the period's routed lines");
  const lines = renderRouterArms(r).split("\n"), i = (h: string) => lines.indexOf(h);
  assert.ok(i("### E0 (cloud-only reference)") >= 0 && i("### E0 (cloud-only reference)") < i("### E0b (triggered task chains)") && i("### E0b (triggered task chains)") < i("### Factors"),
    "pi-economics: ### E0b (triggered task chains) after ### E0, before ### Factors");
});

test("routerArms.e0v2 (review M2): `since` cuts units by their first E0b line, never by arm: a chain begun before it is no unit, cloud-only or as-used", () => {
  const all = logs(), earlyTs = iso(Date.parse("2026-10-01T10:00:00Z"));
  const e0b = (taskId: string, arm: string, extra: Record<string, unknown> = {}) =>
    ({ ...spawn(taskId, `k-${taskId}`, "v2", 13, { arms: [`E0b=${arm}`], planned: "qwen-local", localUp: true, triggered: true, estTokens: 900, ...extra }) });
  all.outcomes.push(session("v2", 8, [], { routerVersion: "0.5.0", cloudOnlyShare: 0.5, arms: undefined }),
    { ...e0b("a", "cloud-only"), ts: earlyTs }, e0b("a2", "cloud-only", { attemptOf: "a", triggered: false }), // drawn cloud-only: every later re-spawn carries the level (router path S)
    { ...e0b("b", "as-used"), ts: earlyTs }, e0b("b2", "as-used", { attemptOf: "b" }),
    e0b("c", "as-used"));
  const gate = (p: { since?: string }) => analyse(all, p).routerArms.e0v2.gate;
  assert.deepEqual(gate({}), { met: false, cloudOnly: 1, asUsed: 2 }, "pi-economics: the whole log: chains a, b, c");
  assert.deepEqual(gate(period), { met: false, cloudOnly: 0, asUsed: 1 }, "pi-economics: since: only c, whose first E0b line is in the period");
});

// pa34 H2 (T3c): Router quality's revert check follows a leaf's merge into its parent's branch up to main; the parent's line may be outside the period.
test("routerQuality: a leaf merged into its parent node's branch (deleted since) is checked on the branch the parent merged into, though the parent's line is after the period", () => {
  const day = 86_400_000, all = qualityLogs();
  const gone: RepoHistory = { has: history.has, clones: () => history.clones("rid").map((c): Clone => ({ ...c, onBranch: (_s, target) => (target === "main" ? true : undefined) })) };
  const lines = [...all.outcomes, mg("lm/p.a", 54, { sessionId: "au1", target: "lm/p", node: "p.a" }), { ...mg("lm/p", 0, { sessionId: "au1", base: "e0e0e0e", commit: "e1e1e1e", node: "p" }), ts: iso(T0 + 2 * day) }];
  const q = analyse({ ...all, outcomes: lines, repos: gone }, { since: "2026-10-05" }).routerQuality.reverts;
  assert.equal(q.notMeasurable["not on target"], 0, "the leaf is on main");
  assert.deepEqual(q.byRepo.map((r) => [r.merged, r.reverted]), [[4, 2]], "a and the leaf are reverted; b has no commit; the parent is in the period too");
});

test("routerQuality (m1): under --until the git history is read as of the end of that day, as E17 reads it: a revert committed later is not seen", () => {
  const q = analyse(qualityLogs(), { since: "2026-10-05", until: "2026-10-05" }).routerQuality.reverts;
  assert.deepEqual(q.byRepo.map((r) => [r.merged, r.reverted, r.pending]), [[2, 0, 1]], "the day-1 revert is after the cut: a is pending (b has no commit)");
});

test("E0b (m3a): a chain's leaf takes the revert of the main branch its parent merged into, though the parent's line is after the period", () => {
  const day = 86_400_000, gone: RepoHistory = { has: history.has, clones: () => history.clones("rid").map((c): Clone => ({ ...c, onBranch: (_s, target) => (target === "main" ? true : undefined) })) };
  const base = logs();
  const all = { ...base, repos: gone, outcomes: [...base.outcomes, session("v2", 8, [], { routerVersion: "0.5.0", cloudOnlyShare: 0.5, arms: undefined }),
    spawn("lm/p.a", "kb", "v2", 13, { arms: ["E0b=cloud-only"], planned: "qwen-local", localUp: true, triggered: true, estTokens: 900 }), verdict("lm/p.a", 21),
    mg("lm/p.a", 14, { sessionId: "v2", target: "lm/p", node: "p.a" }), { ...mg("lm/p", 0, { sessionId: "v2", base: "e0e0e0e", commit: "e1e1e1e", node: "p" }), ts: iso(T0 + 2 * day) }] };
  const revertedOf = (e: ReturnType<typeof analyse>["routerArms"]["e0v2"]) => e.blocks.flatMap((b) => b.rows).reduce((s, r) => ({ yes: s.yes + r.reverted.yes, no: s.no + r.reverted.no, na: s.na + r.reverted.na }), { yes: 0, no: 0, na: 0 });
  const e = analyse(all, { since: "2026-10-05" }).routerArms.e0v2;
  assert.deepEqual(revertedOf(e), { yes: 1, no: 0, na: 0 }, "the leaf is on main: its revert is seen");
  const noParent = { ...all, outcomes: all.outcomes.filter((l) => l.taskId !== "lm/p") };
  assert.deepEqual(revertedOf(analyse(noParent, { since: "2026-10-05" }).routerArms.e0v2), { yes: 0, no: 0, na: 1 }, "no parent line: the deleted branch cannot be asked");
  const cutAt = revertedOf(analyse(all, { since: "2026-10-05", until: "2026-10-05" }).routerArms.e0v2);
  assert.deepEqual(cutAt, { yes: 0, no: 0, na: 1 }, "m1: a parent that merged up after `until` is not known as of it: the leaf is not on main then");
});

// ── pa34 PA-3: `analyse(logs).routerWaits` ──
const wlq = (m: number, o: Record<string, unknown>) => ({ v: 2, ts: at(m), event: "lqueue", taskId: "main", waiter: "main", holder: "child", waitedMs: 100, outcome: "granted", sessionId: "lf", ...o });
function waitsLogs(): Logs {
  const l = logs(), RESET = "2026-10-05T14:00:00.000Z";
  return { ...l, outcomes: [...l.outcomes, wlq(40, { waitedMs: 2000 }), wlq(41, { waiter: "review", taskId: "rv-1", waitedMs: 500 }), wlq(-60 * 24 * 3, { waitedMs: 999_999 }),
      { v: 2, ts: at(42), event: "mqueue", taskId: "r.a", target: "lm/r", branch: "lm/r.a", waitMs: 300, outcome: "merged", rereview: false, sessionId: "lf" },
      { v: 2, ts: at(43), event: "quota", taskId: "main", provider: "loc", window: "5h", source: "quota-wait", kind: "start", resetAt: RESET, sessionId: "lf" }],
    meter: [...l.meter, { v: 1, ts: at(43), sessionId: "lf", kind: "quota-wait", phase: "start", provider: "loc", window: "5h", resetAt: RESET, waitId: "qw-1" },
      { v: 1, ts: at(-60 * 24 * 3), sessionId: "lf", kind: "quota-wait", phase: "start", provider: "loc", window: "5h", resetAt: RESET, waitId: "qw-0" }] };
}

test("routerWaits: the period's lqueue, mqueue and quota lines; a quota-wait meter line reaches the section through analyse() (it is no request line)", () => {
  const w = analyse(waitsLogs(), period).routerWaits;
  assert.deepEqual(w.lqueue!.rows.map((r) => [r.waiter, r.outcome, r.n, r.totalMs]), [["main", "granted", 1, 2000], ["review", "granted", 1, 500]], "the line three days before the period is not counted");
  assert.deepEqual(w.mqueue!.rows.map((r) => [r.outcome, r.n]), [["merged", 1]]);
  const start = w.quota!.rows.find((r) => r.phase === "start")!;
  assert.deepEqual([start.meter, start.router, start.matched], [1, 1, 1], "the meter's quota-wait line (unfiltered meter) matches the router's");
  assert.deepEqual(plainViolations(w), [], "plain data: no path, no function");
});

test("routerWaits: no lqueue, mqueue or quota-wait line is an empty object (the section renders its empty-state lines)", () => {
  assert.deepEqual(analyse(logs(), period).routerWaits, {});
});

// ── pa34 PA-4: `analyse(logs).e17Harm` (the whole log up to asOf*: `since` changes nothing, `until` caps) ──
const e17Logs = (o: Partial<Logs> = {}): Logs => {
  const l = logs();
  return { ...l, outcomes: [...l.outcomes, ...unitLines({ i: 1, arm: "cloud", stratum: "small", at: 0 }), ...unitLines({ i: 2, arm: "qwen", stratum: "small", at: 0, shadow: "revise" })],
    asOf: iso(T0 + 30 * DAY), repos: e17Repos(), ...o };
};
const qwenRow = (a: ReturnType<typeof analyse>) => a.e17Harm!.strata[0].arms[1];

test("e17Harm: the E17 units of the whole log, with the section's arm rows; plain data", () => {
  const a = analyse(e17Logs(), period);
  assert.deepEqual([qwenRow(a).units, qwenRow(a).counted, qwenRow(a).escapes, a.e17Harm!.strata[0].arms[0].units], [1, 1, 1, 1]);
  assert.equal(a.e17Harm!.asOf, iso(T0 + 30 * DAY));
  assert.deepEqual(plainViolations(a.e17Harm), []);
  assert.equal(analyse(logs(), period).e17Harm, undefined, "no E17 review line: no section data");
});

test("e17Harm: `since` changes nothing (the same section for any start, P6)", () => {
  const base = analyse(e17Logs(), { until: "2027-01-01" }).e17Harm;
  for (const since of ["2026-10-05", "2026-11-01", "2026-12-01"]) assert.deepEqual(analyse(e17Logs(), { since, until: "2027-01-01" }).e17Harm, base, since);
  assert.deepEqual(analyse(e17Logs(), { since: "2026-12-01" }).e17Harm, analyse(e17Logs()).e17Harm);
});

test("e17Harm: `until` caps the lines (a shadow after it is not seen) and the git history (a revert after it is not seen); asOf is capped at the end of that day", () => {
  const c = { sessionId: "s-3", branch: "lm/late", commit: sha(300), stratum: "small" as const, arm: "qwen" as const };
  const g = attempt(c, T0), late = [g, mergedLine(c, T0 + 60_000, g.taskId as string), shadowLine(c, T0 + 3 * DAY, g.taskId as string)];
  const rv = e17Repos({ [sha(300)]: T0 + 3 * DAY });
  const before = analyse(e17Logs({ outcomes: [...logs().outcomes, ...late], repos: rv }), { until: "2026-10-06" }).e17Harm!, after = analyse(e17Logs({ outcomes: [...logs().outcomes, ...late], repos: rv }), { until: "2026-10-09" }).e17Harm!;
  assert.deepEqual([before.strata[0].arms[1].shadowed, after.strata[0].arms[1].shadowed], [0, 1], "the shadow of day 3 is seen only by a run that ends after it");
  assert.deepEqual([before.pause, after.pause.length], [[], 1], "so is the revert of day 3");
  assert.equal(before.asOf, "2026-10-06T23:59:59.999Z");
  assert.equal(analyse(e17Logs({ outcomes: [...logs().outcomes, ...late], repos: rv }), { until: "2099-01-01" }).e17Harm!.asOf, iso(T0 + 30 * DAY), "asOf is never moved later");
  const unknown = (until: string) => analyse(e17Logs({ outcomes: [...logs().outcomes, ...late], repos: rv, asOf: undefined }), { until }).e17Harm!;
  assert.deepEqual([unknown("2026-10-06").asOf, unknown("2026-10-06").strata[0].arms[1].shadowed, unknown("2026-10-09").strata[0].arms[1].shadowed], [undefined, 0, 1], "no analysis time: the lines are still cut at the end of `until`");
});
