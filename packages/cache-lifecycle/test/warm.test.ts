import { test } from "node:test";
import assert from "node:assert/strict";
import { decideWarm, stateOf, type WarmDecision, type WarmInput, type WarmState } from "../core/warm.ts";

const MIN = 60_000;
const base: WarmInput = { policy: "orchestrator-aware", actor: true, quotaWait: false, role: "main", runningChildren: 0, awaitingReply: false, finished: false };

// [label, overrides, expected]; action undefined = defer to pi's native rule
const table: Array<[string, Partial<WarmInput>, WarmDecision]> = [
  ["main, no children: native", {}, { action: undefined, reason: "none" }],
  ["main, children running: warm", { runningChildren: 2 }, { action: "warm", reason: "running-children" }],
  ["main, awaitingReply alone is not a reason", { awaitingReply: true }, { action: undefined, reason: "none" }],
  ["child, not awaiting: native", { role: "child" }, { action: undefined, reason: "none" }],
  ["child, awaiting a reply: warm", { role: "child", awaitingReply: true }, { action: "warm", reason: "awaiting-reply" }],
  ["child, runningChildren alone is not a reason", { role: "child", runningChildren: 3 }, { action: undefined, reason: "none" }],
  ["finished main: stop", { finished: true }, { action: "stop", reason: "finished" }],
  ["finished beats running children", { finished: true, runningChildren: 1 }, { action: "stop", reason: "finished" }],
  ["finished child beats awaiting", { role: "child", awaitingReply: true, finished: true }, { action: "stop", reason: "finished" }],
  // QW5.T6's early return in the shell, now in the core (R3a, c, d)
  ["quota wait of the provider: defer", { quotaWait: true, runningChildren: 2 }, { action: undefined, reason: "quota-wait" }],
  ["quota wait beats finished", { quotaWait: true, finished: true }, { action: undefined, reason: "quota-wait" }],
  ["native policy: defer", { policy: "native", runningChildren: 2 }, { action: undefined, reason: "native-policy" }],
  ["native policy beats finished", { policy: "native", finished: true }, { action: undefined, reason: "native-policy" }],
  ["quota wait beats native policy", { quotaWait: true, policy: "native" }, { action: undefined, reason: "quota-wait" }],
  ["no actor API: defer", { actor: false, runningChildren: 2 }, { action: undefined, reason: "no-actor" }],
  ["native policy beats no actor", { actor: false, policy: "native" }, { action: undefined, reason: "native-policy" }],
];

for (const [label, over, want] of table) test(`decideWarm: ${label}`, () => assert.deepEqual(decideWarm({ ...base, ...over }), want));

// R5 (CW.T1): no extension-side cap; pi's own deadlines (30 min idle, 60 min streaming, from the request start) bind first.
test("decideWarm: no extension cap: 90 min idle, children running => warm", () => {
  const idle: object = { idleMs: 90 * MIN, capMs: 60 * MIN }; // what the removed cap read: ignored
  assert.deepEqual(decideWarm({ ...base, runningChildren: 1, ...idle }), { action: "warm", reason: "running-children" }, "pi-economics: the time since the last message does not stop warming");
});

// CW.T3: the session's state, as the decision line names it (R8).
const states: Array<[string, Partial<WarmInput>, WarmState]> = [
  ["no actor API: unknown", { actor: false, finished: true, runningChildren: 2 }, "unknown"],
  ["finished", { finished: true }, "finished"],
  ["finished beats awaiting", { role: "child", awaitingReply: true, finished: true }, "finished"],
  ["child awaiting a reply", { role: "child", awaitingReply: true }, "awaiting"],
  ["main with running children", { runningChildren: 1 }, "running-parent"],
  ["child with running children: none", { role: "child", runningChildren: 2 }, "none"],
  ["main awaiting: none", { awaitingReply: true }, "none"],
  ["nothing: none", {}, "none"],
];
for (const [label, over, want] of states) test(`stateOf: ${label}`, () => assert.equal(stateOf({ ...base, ...over }), want, `pi-economics: state ${want}`));
