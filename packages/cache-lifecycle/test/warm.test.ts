import { test } from "node:test";
import assert from "node:assert/strict";
import { decideWarm, type WarmInput } from "../core/warm.ts";

const MIN = 60_000;
const base: WarmInput = { role: "main", runningChildren: 0, awaitingReply: false, finished: false };

// [label, overrides, expected]; undefined = defer to pi's native rule
const table: Array<[string, Partial<WarmInput>, "warm" | "stop" | undefined]> = [
  ["main, no children: native", {}, undefined],
  ["main, children running: warm", { runningChildren: 2 }, "warm"],
  ["main, awaitingReply alone is not a reason", { awaitingReply: true }, undefined],
  ["child, not awaiting: native", { role: "child" }, undefined],
  ["child, awaiting a reply: warm", { role: "child", awaitingReply: true }, "warm"],
  ["child, runningChildren alone is not a reason", { role: "child", runningChildren: 3 }, undefined],
  ["finished main: stop", { finished: true }, "stop"],
  ["finished beats running children", { finished: true, runningChildren: 1 }, "stop"],
  ["finished child beats awaiting", { role: "child", awaitingReply: true, finished: true }, "stop"],
];

for (const [label, over, want] of table) test(`decideWarm: ${label}`, () => assert.equal(decideWarm({ ...base, ...over }), want));

// R5 (CW.T1): no extension-side cap; pi's own deadlines (30 min idle, 60 min streaming, from the request start) bind first.
test("decideWarm: no extension cap: 90 min idle, children running => warm", () => {
  const idle: object = { idleMs: 90 * MIN, capMs: 60 * MIN }; // what the removed cap read: ignored
  assert.equal(decideWarm({ ...base, runningChildren: 1, ...idle }), "warm", "pi-economics: the time since the last message does not stop warming");
});
