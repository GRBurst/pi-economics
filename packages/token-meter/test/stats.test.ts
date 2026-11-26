// PA1-8, PA1-9 and M3–M7, M10 (spec §5): the statistics of the router sections, closed-form values and limit properties.
import { test } from "node:test";
import assert from "node:assert/strict";
import { pooledSd, quantile, sd, wilson } from "../core/stats.ts";

const near = (a: number, b: number, eps = 1e-3) => assert.ok(Math.abs(a - b) < eps, `${a} vs ${b}`);

test("stats wilson: zero successes keep a positive upper bound (the normal interval would give 0)", () => {
  const w = wilson(0, 10);
  assert.equal(w.lo, 0);
  near(w.hi, 0.2775);
  assert.equal(w.p, 0);
});

test("stats wilson: symmetric about 0.5 at k = n/2; empty sample is NaN", () => {
  const w = wilson(5, 10);
  near(w.lo + w.hi, 1, 1e-9);
  assert.ok(Number.isNaN(wilson(0, 0).lo));
});

test("stats quantile: nearest rank, the median included (M7)", () => {
  const xs = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10];
  assert.equal(quantile(xs, 0.9), 9);
  assert.equal(quantile(xs, 0.5), 5);
  assert.ok(Number.isNaN(quantile([], 0.5)));
});

test("stats sd, pooledSd: the pooled sd of two shifted copies is the sd of one", () => {
  const a = [1, 2, 3, 4], b = a.map((x) => x + 10);
  near(sd(a), 1.29099, 1e-4);
  near(pooledSd([a, b]), sd(a), 1e-9);
  assert.ok(Number.isNaN(sd([1])));
  assert.ok(Number.isNaN(pooledSd([[1], [2]])));
});
