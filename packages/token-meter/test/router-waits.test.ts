// pa34 PA-3 (router waits, spec PA3-1…3): the local queue's and the merge queue's waits, and the router's quota-wait lines against the meter's.
// Lines are shaped on the router's docs/outcome-log.md rows (`lqueue`, `mqueue`, `quota`) and quota-wait's meter line (LOGS.md).
import { test } from "node:test";
import assert from "node:assert/strict";
import { LISTS } from "../core/contract.ts";
import { lqueueOf, mqueueOf, reconcileQuota, type QuotaMatch } from "../core/analyse/router-waits.ts";
import { snapshots, treeOf } from "../core/analyse/router-sessions.ts";
import { iso, T0 } from "./world.ts";

const lq = (waitedMs: unknown, o: Record<string, unknown> = {}) =>
  ({ v: 2, ts: iso(T0), event: "lqueue", taskId: "main", waiter: "main", holder: "child", waitedMs, outcome: "granted", sessionId: "s1", ...o });

test("lqueue: rows by waiter and outcome in the router's order, waits with total, median, p90, max (a granted wait of 0 ms is a wait)", () => {
  const lines = [
    lq(300, { waiter: "child", taskId: "c1", holder: "main" }), lq(50, { outcome: "aborted" }), lq(9000, { waiter: "review", outcome: "timeout", holder: "child" }),
    ...[0, 400, 100, 5000, 200, 300].map((ms) => lq(ms)), lq(10, { waiter: "judge", taskId: "j1" }),
  ];
  const q = lqueueOf(lines)!;
  assert.deepEqual(q.rows.map((r) => [r.waiter, r.outcome, r.n, r.totalMs, r.median, r.p90, r.max]), [
    ["main", "granted", 6, 6000, 200, 5000, 5000], ["main", "aborted", 1, 50, 50, 50, 50], ["child", "granted", 1, 300, 300, 300, 300],
    ["review", "timeout", 1, 9000, 9000, 9000, 9000], ["judge", "granted", 1, 10, 10, 10, 10]], "granted before aborted, main before child, an unknown waiter after the listed ones");
});

test("lqueue (m3b): p90 is nearest rank, so with ten waits it is the ninth, not the tenth", () => {
  const q = lqueueOf([1, 2, 3, 4, 5, 6, 7, 8, 9, 10].map((ms) => lq(ms)))!;
  assert.deepEqual([q.rows[0].n, q.rows[0].p90, q.rows[0].max], [10, 9, 10]);
});

test("lqueue: P1 — the rows' waits plus the untimed lines are the period's lqueue lines; an untimed line is in no time cell", () => {
  const lines = [lq(10), lq(20), lq("5"), lq(undefined), lq(-1), lq(null), lq(Infinity), lq(0), { v: 2, ts: iso(T0), event: "mqueue", waitMs: 5 }];
  const q = lqueueOf(lines)!;
  assert.deepEqual([q.rows.reduce((s, r) => s + r.n, 0), q.untimed], [3, 5]);
  assert.equal(q.rows.length, 1);
  assert.deepEqual([q.rows[0].totalMs, q.rows[0].max], [30, 20]);
});

test("lqueue: the holder table — waiter by holder in the router's order, unknown holders after them, `holder not logged` last", () => {
  const q = lqueueOf([lq(1), lq(2), lq(3, { holder: undefined }), lq(4, { waiter: "child", holder: "main" }), lq(5, { waiter: "review", holder: "gpu" }), lq(6, { waiter: "review", holder: 7 })])!;
  assert.deepEqual(q.holderOrder, ["main", "child", "review", "gpu", "–"]);
  assert.deepEqual(q.holders.map((h) => [h.waiter, ...q.holderOrder.map((k) => h.cells[k])]), [["main", 0, 2, 0, 0, 1], ["child", 1, 0, 0, 0, 0], ["review", 0, 0, 0, 1, 1]]);
});

test("lqueue: the holder columns are the router's holders even when none was seen; a line without a waiter is the row `?`, last", () => {
  const q = lqueueOf([lq(1, { holder: "main" }), lq(2, { waiter: undefined, holder: undefined })])!;
  assert.deepEqual(q.holderOrder, ["main", "child", "review", "–"]);
  assert.deepEqual(q.rows.map((r) => r.waiter), ["main", "?"]);
  assert.deepEqual(q.holders.map((h) => [h.waiter, ...q.holderOrder.map((k) => h.cells[k])]), [["main", 1, 0, 0, 0], ["?", 0, 0, 0, 1]]);
});

test("lqueue: sessions are the distinct main sessions that waited; per-session total wait median and max; lines without a session id are counted", () => {
  const q = lqueueOf([lq(100, { sessionId: "s1" }), lq(200, { sessionId: "s1" }), lq(50, { sessionId: "s2" }), lq(900, { sessionId: "s3" }), lq(7, { sessionId: undefined }), lq(8, { sessionId: "" })])!;
  assert.deepEqual([q.sessions, q.perSession.median, q.perSession.max, q.noSession], [3, 300, 900, 2], "totals 300, 50, 900: nearest-rank median 300");
});

test("lqueue: no lqueue line is undefined; a log of other events too", () => {
  assert.equal(lqueueOf([]), undefined);
  assert.equal(lqueueOf([{ v: 2, ts: iso(T0), event: "mqueue", waitMs: 1 }]), undefined);
  assert.equal(lqueueOf([null, "x", lq(1)] as any[])?.rows.length, 1, "a torn line is skipped");
});

const mq = (waitMs: unknown, o: Record<string, unknown> = {}) =>
  ({ v: 2, ts: iso(T0), event: "mqueue", taskId: "r.a", target: "lm/r", branch: "lm/r.a", waitMs, outcome: "merged", rereview: false, sessionId: "s1", ...o });

test("mqueue: a row per outcome in the router's order, with turns, total, median, p90, max of waitMs and the re-reviews", () => {
  const list = LISTS.ENUMS_V2["mqueue.outcome"]!;
  const lines = [...list].reverse().map((outcome, i) => mq(100 * (i + 1), { outcome })).concat([mq(5, { rereview: true }), mq(15, { rereview: true }), mq(0), mq(1000, { outcome: "x-new" })]);
  const q = mqueueOf(lines)!;
  assert.deepEqual(q.rows.map((r) => r.outcome), [...list, "x-new"], "the router's order, an unknown outcome after it");
  const merged = q.rows[0];
  assert.deepEqual([merged.n, merged.totalMs, merged.median, merged.p90, merged.max, merged.rereview], [4, 820, 5, 800, 800, 2], "waitMs 800, 5, 15, 0: nearest-rank median 5");
});

test("mqueue: P2 — the rows' turns plus the untimed lines are the period's mqueue lines; empty is undefined", () => {
  const q = mqueueOf([mq(1), mq(undefined), mq("2"), mq(-3), mq(0, { outcome: "left" }), { v: 2, ts: iso(T0), event: "lqueue", waitedMs: 3 }])!;
  assert.deepEqual([q.rows.reduce((s, r) => s + r.n, 0), q.untimed, q.rows.length], [2, 3, 2]);
  assert.equal(mqueueOf([]), undefined);
  assert.equal(mqueueOf([lq(1)]), undefined);
});

test("mqueue: only a line with rereview true is a re-review (a string or a missing field is not)", () => {
  const q = mqueueOf([mq(1, { rereview: "true" }), mq(2, { rereview: undefined }), mq(3, { rereview: 1 }), mq(4, { rereview: true })])!;
  assert.equal(q.rows[0].rereview, 1);
});

// ── PA3-3: the router's quota lines of source quota-wait against the meter's quota-wait lines ──
const RESET = "2026-10-05T12:00:00.000Z", SEC = 1000;
/** quota-wait's meter line (LOGS.md *Quota-wait lines*): `ts` is the event's. */
const qm = (phase: string, sessionId: string, at: number, o: Record<string, unknown> = {}) =>
  ({ v: 1, ts: iso(T0 + at), sessionId, kind: "quota-wait", phase, provider: "anthropic", window: "5h", resetAt: RESET, ...(phase === "end" && { waitedMs: 1000 }), ...o });
/** The router's `quota` line of the same event: `ts` is its write time, `sessionId` the main's, `taskId` the waiter's name. */
const qr = (kind: string, at: number, o: Record<string, unknown> = {}) =>
  ({ v: 2, ts: iso(T0 + at), event: "quota", taskId: "main", provider: "anthropic", window: "5h", source: "quota-wait", kind, resetAt: RESET, sessionId: "s-main", ...(kind === "end" && { waitedMs: 1000 }), ...o });
const sess = (id: string, profile: string) => ({ v: 2, ts: iso(T0 - 60_000), event: "session", taskId: id, profile, mainModel: "m", startSet: false, routerVersion: "0.8.0", arms: [] });
const spawn = (name: string, sid: string, parent: string) => ({ v: 2, ts: iso(T0 - 30_000), event: "spawn", taskId: name, sessionId: sid, parentSessionId: parent });
const recon = (meter: any[], router: any[], extra: any[] = []): QuotaMatch | undefined => {
  const outcomes = [sess("s-main", "local-first"), sess("s-cloud", "cloud-first"), spawn("c1", "k1", "s-main"), ...extra, ...router];
  return reconcileQuota(meter, outcomes, treeOf(meter, outcomes), snapshots(outcomes));
};
const row = (q: QuotaMatch | undefined, phase: string) => { const r = q!.rows.find((x) => x.phase === phase)!; return [r.meter, r.router, r.matched, r.meterOnlyLocalFirst, r.meterOnlyOther, r.routerOnly]; };

test("quota: Δts 59 s and 60 s match, 61 s does not; a router line is used once", () => {
  for (const [dt, want] of [[59 * SEC, 1], [60 * SEC, 1], [61 * SEC, 0], [-59 * SEC, 1], [-61 * SEC, 0]] as const) {
    const q = recon([qm("start", "s-main", 0)], [qr("start", dt)]);
    assert.deepEqual(row(q, "start"), [1, 1, want, 1 - want, 0, 1 - want], `Δts ${dt / SEC} s`);
  }
  assert.deepEqual(row(recon([qm("start", "s-main", 0), qm("start", "s-main", SEC)], [qr("start", 0)]), "start"), [2, 1, 1, 1, 0, 0], "one router line pairs one meter line");
});

test("quota: P3 — per phase matched + meter-only = meter lines, matched + router-only = router lines; three phases, always", () => {
  const meter = [qm("start", "s-main", 0), qm("end", "s-main", 5 * SEC), qm("skip", "s-main", 9 * SEC, { window: "7d", resetAt: undefined }), qm("start", "s-cloud", 3 * SEC)];
  const q = recon(meter, [qr("start", SEC), qr("end", 6 * SEC), qr("start", 30 * SEC, { provider: "other" })])!;
  assert.deepEqual(q.rows.map((r) => r.phase), ["start", "end", "skip"]);
  for (const r of q.rows) assert.deepEqual([r.matched + r.meterOnlyLocalFirst + r.meterOnlyOther, r.matched + r.routerOnly], [r.meter, r.router], r.phase);
  assert.deepEqual(row(q, "start"), [2, 2, 1, 0, 1, 1], "the cloud-first session's line is meter-only, other sessions; the other provider's router line is router-only");
  assert.deepEqual(row(q, "skip"), [1, 0, 0, 1, 0, 0], "a local-first session's skip with no router line");
});

test("quota: a match needs the same provider, window and phase; resetAt only when both lines carry one", () => {
  assert.deepEqual(row(recon([qm("start", "s-main", 0)], [qr("start", 0, { window: "7d" })]), "start"), [1, 1, 0, 1, 0, 1], "window");
  assert.deepEqual(row(recon([qm("start", "s-main", 0)], [qr("start", 0, { provider: "lm" })]), "start"), [1, 1, 0, 1, 0, 1], "provider");
  assert.deepEqual(row(recon([qm("start", "s-main", 0)], [qr("start", 0, { resetAt: "2026-10-05T13:00:00.000Z" })]), "start"), [1, 1, 0, 1, 0, 1], "resetAt differs");
  assert.deepEqual(row(recon([qm("start", "s-main", 0)], [qr("start", 0, { resetAt: undefined })]), "start"), [1, 1, 1, 0, 0, 0], "a router line without resetAt still matches");
  assert.deepEqual(row(recon([qm("start", "s-main", 0, { window: undefined })], [qr("start", 0, { window: undefined })]), "start"), [1, 1, 1, 0, 0, 0], "both without a window");
  const q = recon([qm("start", "s-main", 0)], [qr("end", 0)])!;
  assert.deepEqual([row(q, "start"), row(q, "end")], [[1, 0, 0, 1, 0, 0], [0, 1, 0, 0, 0, 1]], "a router end is no match for a meter start");
});

test("quota: the router's line names the main session: another main session does not match; a child's meter line matches its main's router line (root via the tree)", () => {
  assert.deepEqual(row(recon([qm("start", "s-main", 0)], [qr("start", 0, { sessionId: "s-other" })]), "start"), [1, 1, 0, 1, 0, 1], "another main session");
  assert.deepEqual(row(recon([qm("start", "k1", 0, { parentSessionId: "s-main" })], [qr("start", SEC)]), "start"), [1, 1, 1, 0, 0, 0], "the child's line, the main's router line");
  assert.deepEqual(row(recon([qm("start", "s-main", 0)], [qr("start", 0, { sessionId: undefined })]), "start"), [1, 1, 1, 0, 0, 0], "a router line without sessionId matches by provider and time");
});

test("quota: the router's threshold and fallback lines and its headers readings are in no row", () => {
  const q = recon([], [qr("threshold", 0, { source: "headers", utilization: 0.9 }), qr("fallback", 0, { source: "headers", outcome: "deny" }), qr("start", 0, { source: "headers" }), qr("threshold", 0)])!;
  assert.equal(q, undefined, "nothing but unrelated quota lines: no quota-wait line on either side");
  const r = recon([qm("start", "s-main", 0)], [qr("fallback", 0), qr("start", 0, { source: "headers" })])!;
  assert.deepEqual(row(r, "start"), [1, 0, 0, 1, 0, 0]);
});

test("quota: a meter-only line of a local-first session and one of another session are told apart (start profile of the root)", () => {
  const q = recon([qm("start", "s-main", 0), qm("start", "k1", 0, { provider: "p1" }), qm("start", "s-cloud", 0, { provider: "p2" }), qm("start", "s-unknown", 0, { provider: "p3" })], [])!;
  assert.deepEqual(row(q, "start"), [4, 0, 0, 2, 2, 0], "s-main and its child k1 are local-first; s-cloud and a session without a session line are not");
});

test("quota: matched ends whose waitedMs differ are counted with their summed difference; a matched end with equal times is not", () => {
  const q = recon([qm("end", "s-main", 0, { waitedMs: 4_818_000 }), qm("end", "s-main", 10 * SEC, { waitedMs: 7 }, ), qm("end", "s-main", 20 * SEC, { waitedMs: undefined })],
    [qr("end", 0, { waitedMs: 4_818_500 }), qr("end", 10 * SEC, { waitedMs: 7 }), qr("end", 20 * SEC, { waitedMs: 5 })])!;
  assert.deepEqual(row(q, "end"), [3, 3, 3, 0, 0, 0]);
  assert.deepEqual(q.waitedDiff, { n: 1, sumAbsMs: 500 }, "only pairs with a time on both sides");
});

test("quota: followers of one episode (the main and a child) pair each with its own router line, whatever the nearest timestamp (L3)", () => {
  // the child's meter line is the earlier; the main's router line (taskId main) is written 0.5 s after it, the child's router line 4 s after
  const meter = [qm("end", "k1", 0, { waitedMs: 1000, parentSessionId: "s-main" }), qm("end", "s-main", 3 * SEC, { waitedMs: 5000 })];
  const router = [qr("end", 0.5 * SEC, { taskId: "main", waitedMs: 5000 }), qr("end", 4 * SEC, { taskId: "c1", waitedMs: 1000 })];
  const q = recon(meter, router)!;
  assert.deepEqual([row(q, "end"), q.waitedDiff], [[2, 2, 2, 0, 0, 0], { n: 0, sumAbsMs: 0 }], "a nearest-ts pairing would cross them: two differing waits");
});

test("quota: neither side has a quota-wait line — undefined", () => {
  assert.equal(recon([], []), undefined);
  assert.equal(recon([{ v: 3, ts: iso(T0), sessionId: "s-main", kind: "turn" }], []), undefined);
});
