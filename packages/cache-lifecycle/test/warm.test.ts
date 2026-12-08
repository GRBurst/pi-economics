import { test } from "node:test";
import assert from "node:assert/strict";
import { decideWarm, stateOf, type WarmDecision, type WarmInput, type WarmState } from "../core/warm.ts";

const MIN = 60_000;
const base: WarmInput = { policy: "orchestrator-aware", actor: true, quotaWait: false, role: "main", runningChildren: 0, awaitingReply: false, finished: false, retention: "5m", phase: "idle" };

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
  // R3b (CW.T4): an idle session whose requests carry 1h warms as pi's 1 h tier would: not at all
  ["1h idle, children running: stop", { retention: "1h", runningChildren: 2 }, { action: "stop", reason: "retention-1h-idle" }],
  // D135: the 1 h write covers any wait of a streaming session too (pi's 60-min age cap ends its pings): stop in every phase
  ["1h streaming, children running: stop", { retention: "1h", phase: "streaming", runningChildren: 2 }, { action: "stop", reason: "retention-1h-streaming" }],
  ["1h streaming child awaiting a reply: stop", { retention: "1h", phase: "streaming", role: "child", awaitingReply: true }, { action: "stop", reason: "retention-1h-streaming" }],
  ["1h streaming, native policy: stop", { retention: "1h", phase: "streaming", policy: "native" }, { action: "stop", reason: "retention-1h-streaming" }],
  ["1h streaming, quota wait first: defer", { retention: "1h", phase: "streaming", quotaWait: true }, { action: undefined, reason: "quota-wait" }],
  ["5m streaming, children running: still warm", { phase: "streaming", runningChildren: 2 }, { action: "warm", reason: "running-children" }],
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

// CW.T4 (R3b, R4; D135 amends P2): the grid G of 2^9 inputs: policy x actor x quotaWait x role x running x awaiting x finished x retention x phase.
const G: WarmInput[] = [];
for (const policy of ["native", "orchestrator-aware"] as const)
  for (const actor of [false, true])
    for (const quotaWait of [false, true])
      for (const role of ["main", "child"] as const)
        for (const runningChildren of [0, 2])
          for (const awaitingReply of [false, true])
            for (const finished of [false, true])
              for (const retention of ["5m", "1h"] as const)
                for (const phase of ["idle", "streaming"] as const) G.push({ policy, actor, quotaWait, role, runningChildren, awaitingReply, finished, retention, phase });
const show = (w: WarmInput) => JSON.stringify(w);

test("1h stops (property P1/P2 merged, D135): a session whose requests carry 1h stops in every phase, for every role, state and policy, unless quota-wait waits; the reason follows the phase", () => {
  assert.equal(G.length, 512);
  for (const w of G.filter((w) => w.retention === "1h" && !w.quotaWait))
    assert.deepEqual(decideWarm(w), { action: "stop", reason: w.phase === "idle" ? "retention-1h-idle" : "retention-1h-streaming" }, `pi-economics: P1/P2 ${show(w)}`);
});

test("5m ignores phase (property P3): a 5m session's action is today's, idle or streaming", () => {
  for (const w of G.filter((w) => w.retention === "5m"))
    assert.equal(decideWarm({ ...w, phase: "idle" }).action, decideWarm({ ...w, phase: "streaming" }).action, `pi-economics: P3 ${show(w)}`);
});

test("quota wait first (property P4): a wait of the provider defers every input", () => {
  for (const w of G.filter((w) => w.quotaWait)) assert.deepEqual(decideWarm(w), { action: undefined, reason: "quota-wait" }, `pi-economics: P4 ${show(w)}`);
});
