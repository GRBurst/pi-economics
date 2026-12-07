// sched REP-1, REP-3, REP-6: the run's input manifest and `--until yesterday` (pure functions, no files).
import { test } from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { fileEntry, renderInputs, utcDayBefore, type Inputs } from "../core/analyse/inputs.ts";

// review m3: the day is a UTC day whatever the machine's zone; Kiritimati (UTC+14) makes a local-time day visibly wrong.
process.env.TZ = "Pacific/Kiritimati";

test("utcDayBefore: the UTC day before the instant's UTC day (sched REP-1 a)", () => {
  assert.equal(utcDayBefore(new Date("2027-01-01T00:00:00Z")), "2026-12-31");
  assert.equal(utcDayBefore(new Date("2028-03-01T12:00:00Z")), "2028-02-29");
  assert.equal(utcDayBefore(new Date("2026-03-01T23:59:00Z")), "2026-02-28");
});

test("utcDayBefore: for every sampled instant, the day before its UTC day, and that day has ended (sched REP-1 b)", () => {
  const start = Date.UTC(2028, 1, 27);
  for (let h = 0; h < 24 * 5; h++) {
    const t = new Date(start + h * 3_600_000 + 1234);
    const d = utcDayBefore(t);
    assert.equal(Date.parse(d + "T00:00:00Z") + 86_400_000, Date.UTC(t.getUTCFullYear(), t.getUTCMonth(), t.getUTCDate()), `pi-economics: utcDayBefore(${t.toISOString()}) = ${d}`);
    assert.ok(Date.parse(d + "T23:59:59.999Z") < t.getTime(), `pi-economics: ${d} has not ended at ${t.toISOString()}`);
  }
});

test("fileEntry: bytes are the buffer's length and the sha256 of the very buffer (sched REP-3 d)", () => {
  const buf = Buffer.from("é€\n", "utf8");
  assert.equal(buf.length, 6);
  const e = fileEntry("meter", "2026-10.jsonl", buf);
  assert.deepEqual(e, { log: "meter", name: "2026-10.jsonl", bytes: 6, sha256: createHash("sha256").update(buf).digest("hex") });
  assert.match(e.sha256, /^[0-9a-f]{64}$/);
});

test("renderInputs: the exact lines of spec §3 (sched REP-6), files in the order given", () => {
  const inputs: Inputs = {
    version: "0.12.0",
    since: "2026-10-01",
    until: "2026-10-31",
    asOf: "2026-10-31T23:59:59.999Z",
    files: [
      { log: "meter", name: "2026-10.jsonl", bytes: 1234, sha256: "a".repeat(64) },
      { log: "settings", name: "token-meter/settings.json", bytes: 2, sha256: "b".repeat(64) },
    ],
    repos: [{ name: "repos[0]", repoId: "abc123def456", head: "c".repeat(40), refs: "d".repeat(64) }, { name: "--repo #1" }],
  };
  assert.equal(
    renderInputs(inputs),
    [
      "",
      "## Inputs",
      "",
      "as of 2026-10-31T23:59:59.999Z (since 2026-10-01, until 2026-10-31); token-meter 0.12.0",
      "| log | file | bytes | sha256 |",
      "| meter | 2026-10.jsonl | 1234 | " + "a".repeat(64) + " |",
      "| settings | token-meter/settings.json | 2 | " + "b".repeat(64) + " |",
      "repositories: repos[0] abc123def456 HEAD " + "c".repeat(12) + " refs " + "d".repeat(12) + ", --repo #1 ? HEAD ? refs ?",
      "",
    ].join("\n"),
  );
});

test("renderInputs: `the first line` and `none` when unset, `repositories: none` without repos", () => {
  const text = renderInputs({ version: "0.12.0", asOf: "2026-10-31T23:59:59.999Z", files: [], repos: [] });
  assert.equal(text, "\n## Inputs\n\nas of 2026-10-31T23:59:59.999Z (since the first line, until none); token-meter 0.12.0\n| log | file | bytes | sha256 |\nrepositories: none\n");
});
