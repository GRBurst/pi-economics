// pa34 T3b (spec §4, L7): the cell formatters of the router waits and E17 harm sections.
import { test } from "node:test";
import assert from "node:assert/strict";
import { dur, pc1, pvalue } from "../core/analyse/fmt.ts";

test("dur: ms below 999.5, seconds below 59.95 s, minutes below 59.95 min, else hours; the unit changes where the rounded figure would read 1000 ms, 60.0 s or 60.0 min", () => {
  const got = [NaN, Infinity, 0, 400, 999.4, 999.5, 1500, 59_949, 59_950, 90_000, 3_596_999, 3_597_000, 5_400_000].map(dur);
  assert.deepEqual(got, ["–", "–", "0 ms", "400 ms", "999 ms", "1.0 s", "1.5 s", "59.9 s", "1.0 min", "1.5 min", "59.9 min", "1.0 h", "1.5 h"]);
});

test("pvalue: three decimals, `p < 0.001` below", () => {
  assert.deepEqual([0.0004, 0.001, 0.0123, 1].map(pvalue), ["p < 0.001", "p = 0.001", "p = 0.012", "p = 1.000"]);
});

test("pc1: a percentage with one decimal; a non-finite value is a dash", () => {
  assert.deepEqual([0.034, 0, 1, NaN].map(pc1), ["3.4%", "0.0%", "100.0%", "–"]);
});
