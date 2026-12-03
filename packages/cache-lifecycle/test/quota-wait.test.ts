// R32: while quota-wait waits on a provider, cache-lifecycle leaves the warming decision of every session of that
// provider to pi (a warming ping would only fail against the exhausted quota).
import { test } from "node:test";
import assert from "node:assert/strict";
import { install } from "../core/shell.ts";
import { defaults } from "../core/settings.ts";
import { fakeCtx, fakePi } from "./fake-pi.ts";

const MIN = 60_000;
type Wait = { sessionId: string; provider: string };
const registry = (waits: Wait[]) => ({ version: 1 as const, waits: () => waits });
// A main session with a running child: cache-lifecycle's own rule says warm.
const api = { list: () => [{ name: "a", sessionId: "c1", state: "running" }] as never, subscribe: () => () => {} };
const setup = (quotaWait?: () => unknown) => {
  const f = fakePi();
  install(f.pi as never, { settings: defaults(), now: () => 100 * MIN, api: () => api, ...(quotaWait ? { quotaWait: quotaWait as never } : {}) });
  return (provider: string | undefined) =>
    f.call("cache_warming_decision", { type: "cache_warming_decision", action: "stop" }, { ...fakeCtx("main"), ...(provider ? { model: { provider } } : {}) });
};

test("defers for provider with a wait (R32.a): a wait of another session of the same provider leaves the decision to pi", () => {
  const decide = setup(() => registry([{ sessionId: "other", provider: "p" }]));
  assert.equal(decide("p"), undefined, "pi-economics: the wait of provider p must defer this session's warming");
});

test("a wait of another provider, or no registry: the decision is unchanged (R32.a)", () => {
  assert.deepEqual(setup(() => registry([{ sessionId: "other", provider: "q" }]))("p"), { action: "warm" }, "pi-economics: another provider's wait changes nothing");
  assert.deepEqual(setup(() => undefined)("p"), { action: "warm" }, "pi-economics: without quota-wait the decision stands");
  assert.deepEqual(setup(() => registry([{ sessionId: "main", provider: "p" }]))(undefined), { action: "warm" }, "pi-economics: a session without a model is not deferred");
});

test("an unknown registry version is ignored", () => {
  const decide = setup(() => ({ version: 2, waits: () => [{ sessionId: "other", provider: "p" }] }));
  assert.deepEqual(decide("p"), { action: "warm" }, "pi-economics: only version 1 of the registry is read");
});

test("the registry is read from globalThis.__quotaWait_v1 by default", () => {
  const g = globalThis as { __quotaWait_v1?: unknown };
  g.__quotaWait_v1 = registry([{ sessionId: "other", provider: "p" }]);
  try {
    assert.equal(setup()("p"), undefined, "pi-economics: the default registry is globalThis.__quotaWait_v1");
    assert.deepEqual(setup()("q"), { action: "warm" }, "pi-economics: a wait of p does not defer q");
  } finally {
    delete g.__quotaWait_v1;
  }
});
