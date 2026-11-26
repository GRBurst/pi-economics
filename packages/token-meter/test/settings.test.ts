import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { defaults, loadSettings } from "../core/settings.ts";

const tmp = () => mkdtempSync(join(tmpdir(), "token-meter-"));

test("missing file → defaults", () => {
  assert.deepEqual(loadSettings("/nonexistent/settings.json"), defaults());
});

test("known keys override defaults, unknown keys and wrong types are ignored", () => {
  const f = join(tmp(), "settings.json");
  writeFileSync(f, JSON.stringify({ dir: "m2", enabled: "yes", extra: 1 }));
  assert.deepEqual(loadSettings(f), { ...defaults(), dir: "m2" });
});

test("plans: read through parsePlans (malformed plans dropped); default none", () => {
  assert.deepEqual(defaults().plans, {});
  const f = join(tmp(), "settings.json");
  writeFileSync(f, JSON.stringify({ plans: { "p-local": { billing: "local" }, bad: { billing: 1 } } }));
  assert.deepEqual(loadSettings(f), { ...defaults(), plans: { "p-local": { billing: "local", windows: [] } } });
  writeFileSync(f, JSON.stringify({ plans: [{ billing: "local" }] }));
  assert.deepEqual(loadSettings(f), defaults());
});

test("invalid JSON → defaults (never partly applied)", () => {
  const f = join(tmp(), "settings.json");
  writeFileSync(f, "{ not json");
  assert.deepEqual(loadSettings(f), defaults());
});

test("M8 currency.rates: positive numbers under keys FROM/TO (three capitals each) are kept, anything else is dropped; default none", () => {
  assert.deepEqual(defaults().currency, { rates: {} });
  const f = join(tmp(), "settings.json");
  writeFileSync(f, JSON.stringify({ currency: { rates: { "USD/EUR": 0.92, "EUR/USD": 0, "usd/eur": 1, "USD/EURO": 1, "GBP/USD": "1.2", "CHF/EUR": -1 } } }));
  assert.deepEqual(loadSettings(f).currency, { rates: { "USD/EUR": 0.92 } });
  writeFileSync(f, JSON.stringify({ currency: [1], plans: {} }));
  assert.deepEqual(loadSettings(f).currency, { rates: {} });
});

test("PA repos: absolute paths are kept with their index in the file, relative entries and non-strings dropped with one warning each naming the index; default none", () => {
  assert.deepEqual(defaults().repos, []);
  const f = join(tmp(), "settings.json");
  writeFileSync(f, JSON.stringify({ repos: ["/srv/a", "rel/b", 3, "/srv/c"] }));
  const warned: string[] = [];
  assert.deepEqual(loadSettings(f, (m) => warned.push(m)).repos, [{ index: 0, path: "/srv/a" }, { index: 3, path: "/srv/c" }]);
  assert.deepEqual(warned, ["settings repos[1]: not an absolute path, ignored", "settings repos[2]: not an absolute path, ignored"]);
  writeFileSync(f, JSON.stringify({ repos: "/srv/a" }));
  assert.deepEqual(loadSettings(f).repos, [], "not an array: default");
});

test("PA e1SplitAt: an ISO date (UTC midnight) or a time with Z or an offset is kept; local time, an unparsable or a non-string value is the default \"\" with a warning", () => {
  assert.equal(defaults().e1SplitAt, "");
  const f = join(tmp(), "settings.json");
  for (const [v, want] of [["2026-10-05", "2026-10-05"], ["2026-10-05T10:35:00Z", "2026-10-05T10:35:00Z"], ["2026-10-05T12:35+02:00", "2026-10-05T12:35+02:00"],
    ["2026-10-05T10:35:00", ""], ["2026-10-05 10:35", ""], ["Oct 5 2026", ""], ["last week", ""], [20261005, ""]] as const) {
    writeFileSync(f, JSON.stringify({ e1SplitAt: v }));
    const warned: string[] = [];
    assert.equal(loadSettings(f, (m) => warned.push(m)).e1SplitAt, want, String(v));
    assert.deepEqual(warned, want ? [] : ["settings e1SplitAt: not an ISO date or a time with Z or an offset, ignored"], String(v));
  }
});
