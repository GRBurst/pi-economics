// The warming decision's helpers (CW R2, R8).
import { test } from "node:test";
import assert from "node:assert/strict";
import { phaseOf } from "../core/decision.ts";

test("phaseOf: ctx.isIdle() wins over continuationProbability", () => {
  assert.equal(phaseOf({ continuationProbability: 1 }, { isIdle: () => true }), "idle", "pi-economics: isIdle true => idle");
  assert.equal(phaseOf({ continuationProbability: 0.15 }, { isIdle: () => false }), "streaming", "pi-economics: isIdle false => streaming");
});

test("phaseOf without isIdle: pi's continuationProbability below 1 is idle, else streaming", () => {
  assert.equal(phaseOf({ continuationProbability: 0.15 }, {}), "idle", "pi-economics: 0.15 (pi's idle estimate) => idle");
  assert.equal(phaseOf({ continuationProbability: 1 }, {}), "streaming", "pi-economics: 1 (pi's streaming estimate) => streaming");
  assert.equal(phaseOf({}, {}), "streaming", "pi-economics: unknown => streaming (today's rule)");
  assert.equal(phaseOf({ continuationProbability: "0.15" }, {}), "streaming", "pi-economics: a non-number => streaming");
});
