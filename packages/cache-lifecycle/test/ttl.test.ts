import { test } from "node:test";
import assert from "node:assert/strict";
import { applyTtl, ttlOfPayload } from "../core/ttl.ts";

const payload = () => ({
  model: "m",
  system: [{ type: "text", text: "s", cache_control: { type: "ephemeral" } }],
  tools: [{ name: "t", cache_control: { type: "ephemeral", ttl: "5m" } }],
  messages: [
    { role: "user", content: [{ type: "text", text: "a" }] },
    { role: "user", content: [{ type: "text", text: "b", cache_control: { type: "ephemeral" } }] },
  ],
});

test("sets ttl on every cache_control breakpoint, keeps the rest", () => {
  const out = applyTtl(payload(), "1h") as ReturnType<typeof payload>;
  assert.deepEqual(out.system[0].cache_control, { type: "ephemeral", ttl: "1h" });
  assert.deepEqual(out.tools[0].cache_control, { type: "ephemeral", ttl: "1h" });
  assert.deepEqual((out.messages[1].content[0] as any).cache_control, { type: "ephemeral", ttl: "1h" });
  assert.deepEqual(out.messages[0], payload().messages[0]);
});

test("does not mutate its input", () => {
  const p = payload();
  applyTtl(p, "1h");
  assert.deepEqual(p, payload());
});

test("non-object payloads pass through", () => {
  for (const v of [undefined, null, "x", 3]) assert.equal(applyTtl(v, "1h"), v);
});

// CW.T5 (R1): the cache lifetime a payload carries.
const bp = (ttl?: string) => ({ type: "ephemeral", ...(ttl ? { ttl } : {}) });
const withMessages = (...cc: Array<object | undefined>) => ({
  model: "m",
  messages: cc.map((c, i) => ({ role: "user", content: [{ type: "text", text: String(i), ...(c ? { cache_control: c } : {}) }] })),
});

test("ttlOfPayload: 1h nested in messages[*].content[*]", () => assert.equal(ttlOfPayload(withMessages(undefined, bp("1h"))), "1h", "pi-economics: a nested 1h breakpoint"));
test("ttlOfPayload: explicit 5m", () => assert.equal(ttlOfPayload(withMessages(bp("5m"))), "5m", "pi-economics: ttl 5m"));
test("ttlOfPayload: a breakpoint without ttl is 5m", () => assert.equal(ttlOfPayload(payload()), "5m", "pi-economics: no ttl = the provider's default 5m"));
test("ttlOfPayload: mixed breakpoints: 1h wins", () => {
  assert.equal(ttlOfPayload(withMessages(bp("5m"), bp(), bp("1h"))), "1h", "pi-economics: one 1h breakpoint makes the payload 1h");
  assert.equal(ttlOfPayload(withMessages(bp(), bp("1h"), bp("5m"))), "1h", "pi-economics: order does not matter");
});
test("ttlOfPayload: no breakpoint at all is undefined", () => {
  assert.equal(ttlOfPayload(withMessages(undefined, undefined)), undefined, "pi-economics: no cache_control");
  for (const v of [undefined, null, "x", 3, [], {}]) assert.equal(ttlOfPayload(v), undefined, `pi-economics: ${JSON.stringify(v)}`);
  assert.equal(ttlOfPayload({ cache_control: null }), undefined, "pi-economics: a null cache_control is no breakpoint");
});
test("ttlOfPayload(applyTtl(p, t)) === t for every fixture payload with a breakpoint (property)", () => {
  for (const p of [payload(), withMessages(bp()), withMessages(undefined, bp("5m")), withMessages(bp("1h"), bp())])
    for (const t of ["5m", "1h"] as const) assert.equal(ttlOfPayload(applyTtl(p, t)), t, `pi-economics: ${t} of ${JSON.stringify(p)}`);
});
