// PA1-10 (E1 re-prefill of local requests): classification by end order, cells, coverage.
import { test } from "node:test";
import assert from "node:assert/strict";
import { e1, e1Requests, type E1Req } from "../core/analyse/e1.ts";
import { wilson } from "../core/stats.ts";
import { snapshots, treeOf } from "../core/analyse/router-sessions.ts";
import { type Plans } from "../core/plans.ts";
import { iso, MIN, T0, turn } from "./world.ts";

const plans: Plans = { loc: { billing: "local", windows: [] }, loc2: { billing: "local", windows: [] } };
const L = (sessionId: string, endMin: number, o: Record<string, unknown> = {}) => turn(sessionId, T0 + endMin * MIN, { provider: "loc", model: "q", costUsd: 0, input: 1000, ...o });
const reqs = (meter: any[], period = {}, split?: string, outcomes: any[] = []) => e1Requests(meter, period, plans, treeOf(meter, outcomes), snapshots(outcomes), split);
const follows = (rs: ReturnType<typeof reqs>) => rs.map((r) => [r.ts, r.followsOther]);

test("classify: the predecessor is the previous local request of the provider by end order; the first request is 'no'", () => {
  const rs = reqs([L("a", 0), L("a", 5), L("b", 10), L("b", 15)]);
  assert.deepEqual(rs.map((r) => r.followsOther), [false, false, true, false]);
});

test("classify: A sends while B runs and A runs after B: A follows B (the send time would put A's own earlier request first)", () => {
  // B runs 0–10 min (ends at 10); A's own earlier request ended at 2; A sends at 5 (queued) and ends at 15 after B.
  const rs = reqs([L("a", 2, { durationMs: 2 * MIN }), L("b", 10, { durationMs: 10 * MIN }), L("a", 15, { durationMs: 10 * MIN })]);
  assert.deepEqual(rs.map((r) => r.followsOther), [false, true, true]);
});

test("classify: the predecessor is searched in the whole meter, not only the period (the first request of a period follows a request before it)", () => {
  const day = (d: number, s: string) => L(s, d * 24 * 60);
  const meter = [day(0, "b"), day(1, "a"), L("a", 24 * 60 + 1)];
  const rs = reqs(meter, { since: iso(T0 + 24 * 60 * MIN).slice(0, 10) });
  assert.equal(rs.length, 2, "only the period's requests are counted");
  assert.deepEqual(rs.map((r) => r.followsOther), [true, false]);
});

test("classify: a predecessor without input counts; other providers, cloud lines, errors and warming lines are no predecessors; equal ts is none", () => {
  assert.deepEqual(reqs([L("b", 0, { input: undefined }), L("a", 5)]).map((r) => r.followsOther), [true], "b has no input: it is not counted but it is a predecessor");
  assert.deepEqual(reqs([L("b", 0, { provider: "loc2" }), L("a", 5)]).map((r) => r.followsOther), [false, false], "loc2 is counted too, its own first request");
  assert.deepEqual(reqs([L("b", 0), turn("b", T0 + 2 * MIN), { ...L("b", 3), status: "error" }, { ...L("b", 4), kind: "warming" }, L("a", 5)]).map((r) => r.followsOther), [false, true], "only the local request at 0 precedes a");
  assert.deepEqual(reqs([L("b", 5), L("a", 5)]).map((r) => r.followsOther), [false, false], "equal ts: neither precedes the other");
});

test("classify: the period is before / after the split by Date.parse (an ISO date or a time); no valid split is one period 'all'", () => {
  const meter = [L("a", 0), L("a", 60 * 24), L("a", 3 * 60 * 24)];
  const at = (split?: string) => reqs(meter, {}, split).map((r) => r.period);
  assert.deepEqual(at("2026-10-06"), ["before", "after", "after"], "T0 is 2026-10-05T10:00Z");
  assert.deepEqual(at(iso(T0 + 60 * 24 * MIN)), ["before", "after", "after"], "ts = split is after");
  assert.deepEqual(at("not a date"), ["all", "all", "all"]);
  assert.deepEqual(at(undefined), ["all", "all", "all"]);
  assert.deepEqual(at(""), ["all", "all", "all"]);
});

test("classify: the version is the root session's snapshot version, '–' without one; timings are carried and `timed` needs all four", () => {
  const out = [{ v: 2, event: "session", ts: iso(T0), taskId: "m", routerVersion: "0.8.0", profile: "local-first" }];
  const meter = [L("c", 0, { parentSessionId: "m", promptMs: 5, genMs: 6, cacheN: 7, promptN: 8 }), L("x", 5, { promptMs: 5 })];
  const rs = reqs(meter, {}, undefined, out);
  assert.deepEqual(rs.map((r) => r.version), ["0.8.0", "–"]);
  assert.deepEqual(rs.map((r) => r.timed), [true, false]);
  assert.deepEqual([rs[0].promptMs, rs[0].cacheN, rs[0].promptN, rs[1].cacheN], [5, 7, 8, undefined]);
});

test("classify: only requests with a numeric input are counted", () => {
  assert.equal(reqs([L("a", 0), L("a", 1, { input: undefined }), L("a", 2, { input: "7" })]).length, 1);
});

// ---- cells and coverage (PA1-10 d, e)
const R = (input: number, o: Partial<E1Req> = {}): E1Req => ({ ts: "2026-10-05T10:00:00Z", period: "all", version: "0.8.0", followsOther: false, followsOtherModel: false, model: "p/m", input, timed: false, ...o });

test("cells: requests, nearest-rank median and p90 of input, the share above 20k with its Wilson interval", () => {
  const [c] = e1([R(1000), R(2000), R(30000), R(40000), R(5000)]).cells;
  assert.deepEqual([c.requests, c.median, c.p90], [5, 5000, 40000]);
  assert.deepEqual(c.large, wilson(2, 5));
  assert.equal(e1([R(1), R(2), R(3), R(4)]).cells[0].median, 2, "nearest rank, not the mean of the middle two");
  assert.equal(e1([R(20000)]).cells[0].large.k, 0, "above 20000, not at");
});

test("cells: promptMs median and prefix reuse over the lines carrying them, – (NaN) without", () => {
  const [c] = e1([R(1, { promptMs: 100, cacheN: 90, promptN: 10 }), R(1, { promptMs: 300, cacheN: 0, promptN: 100 }), R(1), R(1, { promptMs: 200 })]).cells;
  assert.equal(c.promptMedian, 200);
  assert.equal(c.prefixReuse, 90 / 200);
  const [none] = e1([R(1)]).cells;
  assert.ok(Number.isNaN(none.promptMedian) && Number.isNaN(none.prefixReuse));
});

test("cells: one per period × version × follows-other, ordered before/after/all, – then semver, yes before no (property: Σ requests = requests)", () => {
  const rs = [R(1, { period: "after", version: "0.10.0" }), R(1, { period: "before", version: "–" }), R(1, { period: "after", version: "0.9.0", followsOther: true }), R(1, { period: "after", version: "0.9.0" }),
    R(1, { period: "before", version: "0.9.0" }), R(1, { period: "before", version: "–" })];
  const s = e1(rs);
  assert.deepEqual(s.cells.map((c) => [c.period, c.version, c.followsOther, c.requests]), [["before", "–", false, 2], ["before", "0.9.0", false, 1], ["after", "0.9.0", true, 1], ["after", "0.9.0", false, 1], ["after", "0.10.0", false, 1]]);
  assert.equal(s.cells.reduce((n, c) => n + c.requests, 0), rs.length);
});

test("coverage: per period, the requests carrying all four timings over all requests; the split date is kept only when it parses", () => {
  const s = e1([R(1, { period: "before" }), R(1, { period: "after", timed: true }), R(1, { period: "after", timed: true }), R(1, { period: "after" })], "2026-11-13");
  assert.deepEqual(s.coverage, [{ period: "before", timed: 0, requests: 1 }, { period: "after", timed: 2, requests: 3 }]);
  assert.equal(s.splitAt, "2026-11-13");
  assert.equal(e1([R(1)], "garbage").splitAt, undefined);
  assert.deepEqual(e1([]), { splitAt: undefined, cells: [], coverage: [] });
});

test("version: a request of a session whose lines disagree on arms (X_arms) still carries its root's routerVersion", () => {
  const sess = (m: number, arms: string[]) => ({ v: 2, ts: iso(T0 + m * MIN), event: "session", taskId: "x", profile: "local-first", routerVersion: "0.3.1", arms });
  const rs = reqs([L("x", 5)], {}, undefined, [sess(0, ["E2=small"]), sess(1, ["E2=large"])]);
  assert.deepEqual(rs.map((r) => r.version), ["0.3.1"]);
});

// qf (router 0.9.0, PE3): fast and deep share one server, so a request whose predecessor ran another model also pays a model swap.
test("classify: followsOtherModel = the previous local request of the provider ran another model (the first request: no; same session counts)", () => {
  const rs = reqs([L("a", 0, { model: "fast" }), L("a", 5, { model: "deep" }), L("b", 10, { model: "deep" }), L("b", 15, { model: "fast" })]);
  assert.deepEqual(rs.map((r) => r.followsOtherModel), [false, true, false, true]);
  assert.deepEqual(rs.map((r) => r.followsOther), [false, false, true, false], "independent of followsOther (session)");
  assert.deepEqual(reqs([L("b", 0, { model: "deep", input: undefined }), L("a", 5, { model: "fast" })]).map((r) => r.followsOtherModel), [true], "a predecessor without input counts");
  assert.deepEqual(reqs([L("b", 0, { model: "deep", provider: "loc2" }), L("a", 5, { model: "fast" })]).map((r) => r.followsOtherModel), [false, false], "another provider is no predecessor");
});

test("cells: one per period × version × follows-other × follows-other-model, the model swap after the plain one", () => {
  const rs = [R(1, { followsOtherModel: true }), R(1), R(1, { followsOther: true, followsOtherModel: true }), R(1, { followsOther: true }), R(1)];
  const s = e1(rs);
  assert.deepEqual(s.cells.map((c) => [c.followsOther, c.followsOtherModel, c.requests]), [[true, false, 1], [true, true, 1], [false, false, 2], [false, true, 1]]);
  assert.equal(s.cells.reduce((n, c) => n + c.requests, 0), rs.length);
});

// qf review M3: the cells carry the model of the request (provider/model), so a model switch and a deploy separate without a date.
test("classify: model = provider/model of the request", () => {
  assert.deepEqual(reqs([L("a", 0, { model: "fast" }), L("a", 5, { model: "deep", provider: "loc" })]).map((r) => r.model), ["loc/fast", "loc/deep"]);
});

test("cells: one per period × version × model × follows-other × follows-other-model, models in name order within a version", () => {
  const rs = [R(1, { model: "p/deep" }), R(1, { model: "p/deep" }), R(1, { model: "p/fast" }), R(1, { model: "p/fast", followsOther: true })];
  const s = e1(rs);
  assert.deepEqual(s.cells.map((c) => [c.model, c.followsOther, c.requests]), [["p/deep", false, 2], ["p/fast", true, 1], ["p/fast", false, 1]]);
});
