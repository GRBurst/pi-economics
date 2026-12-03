// The warming decision's helpers (CW R2, R8).
import { test } from "node:test";
import assert from "node:assert/strict";
import { delayMsOf, phaseOf, promptTokensOf, WARMING_DECISION } from "../core/decision.ts";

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

// R8: pi's delay for a cache lifetime of T seconds (getCacheWarmingDelayMs: max(1, floor(min(0.9 T, T - 10 s))), none for T <= 10 s).
test("delayMsOf (property P8): pi's warming delay", () => {
  assert.equal(delayMsOf(300), 270_000, "pi-economics: 5 min => 4.5 min");
  assert.equal(delayMsOf(3600), 3_240_000, "pi-economics: 1 h => 54 min");
  assert.equal(delayMsOf(10), undefined, "pi-economics: 10 s => no warming");
  assert.equal(delayMsOf(undefined), undefined, "pi-economics: unknown lifetime => unknown");
  assert.equal(delayMsOf(11), 1000, "pi-economics: 11 s => T - 10 s");
  for (let t = 11; t <= 7200; t += 7) {
    const d = delayMsOf(t)!;
    assert.ok(Number.isInteger(d) && d >= 1 && d < t * 1000, `pi-economics: ${t} s => ${d} ms within (0, T)`);
  }
});

// R8: pi's lastPromptTokens: the LAST assistant message entry, whatever its usage.
const am = (usage?: object) => ({ type: "message", message: { role: "assistant", ...(usage ? { usage } : {}) } });
const u = (input: number, cacheRead: number, cacheWrite: number) => ({ input, cacheRead, cacheWrite, output: 99 });
test("promptTokensOf: the last assistant message's input + cacheRead + cacheWrite", () => {
  assert.equal(promptTokensOf([am(u(1, 2, 3)), am(u(10, 20_000, 300))]), 20_310, "pi-economics: the last assistant message wins");
  const after = [{ type: "message", message: { role: "toolResult", usage: u(5, 5, 5) } }, { type: "custom", customType: "x", data: {} }, { type: "usage", kind: "cache_warm", usage: u(7, 7, 7) }];
  assert.equal(promptTokensOf([am(u(10, 20, 30)), ...after]), 60, "pi-economics: tool results, custom and usage entries after it are no assistant messages");
});
test("promptTokensOf: the last assistant aborted with zero usage => 0, although an earlier one has usage", () => {
  assert.equal(promptTokensOf([am(u(10, 20_000, 300)), am(u(0, 0, 0))]), 0, "pi-economics: no skipping (pi's rule)");
});
test("promptTokensOf: no usage or no assistant message => 0", () => {
  assert.equal(promptTokensOf([am(u(10, 20, 30)), am()]), 0, "pi-economics: the last assistant message has no usage");
  assert.equal(promptTokensOf([{ type: "message", message: { role: "user" } }]), 0, "pi-economics: no assistant message");
  assert.equal(promptTokensOf([]), 0, "pi-economics: an empty branch");
  assert.equal(promptTokensOf([null, 3, am({ input: "x", cacheRead: 5 })]), 5, "pi-economics: a non-number field counts 0");
});

test("the decision channel", () => assert.equal(WARMING_DECISION, "pi-economics:warming-decision:v1", "pi-economics: the wire's channel name"));
