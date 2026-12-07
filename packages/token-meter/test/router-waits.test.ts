// pa34 PA-3 (router waits, spec PA3-1…3): the local queue's and the merge queue's waits, and the router's quota-wait lines against the meter's.
// Lines are shaped on the router's docs/outcome-log.md rows (`lqueue`, `mqueue`, `quota`) and quota-wait's meter line (LOGS.md).
import { test } from "node:test";
import assert from "node:assert/strict";
import { LISTS } from "../core/contract.ts";
import { lqueueOf, mqueueOf } from "../core/analyse/router-waits.ts";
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
