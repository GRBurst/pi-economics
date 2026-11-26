// PA1-10 (the E0 and factor sections of `## Router arms`): the rendered text of fixed fixtures equals test/golden/router-*.txt byte
// for byte, plus literal assertions on the lines the goldens must not lose (the G2 label, `$ not measurable`, the empty states).
// A mismatch fails with the actual text on one `GOLDEN-ACTUAL <name> <json>` line, which is what the golden file is made from; the
// test never writes a golden.
import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { e0 } from "../core/analyse/e0.ts";
import { factorsSection } from "../core/analyse/router-arms.ts";
import { type Snapshots } from "../core/analyse/router-sessions.ts";
import { type SessionUnit } from "../core/analyse/router-units.ts";
import { renderE0, renderFactors } from "../core/analyse/render-router.ts";
import { su, task } from "./router-kit.ts";

const snaps = (o: Partial<Snapshots> = {}): Snapshots => ({ sessions: [], armsDisagree: [], lmDisagree: [], e0Contradict: [], malformed: 0, ...o });
const golden = (name: string, actual: string): void => {
  const file = new URL(`./golden/${name}.txt`, import.meta.url);
  const expected = existsSync(file) ? readFileSync(file, "utf8") : "";
  if (actual !== expected) assert.fail(`golden ${name} differs\nGOLDEN-ACTUAL ${name} ${JSON.stringify(actual)}`);
};

/** `n` cloud-first E0 sessions of one arm: session i costs `base + 0.5 (i mod 4)`, has 3 tasks of which task k is accepted unless `reject` says no. */
const e0Sessions = (arm: "cloud-only" | "as-used", n: number, o: { base: number; reject?: (i: number, k: number) => boolean; share?: number; version?: string; prefix: string; checked?: boolean }): SessionUnit[] =>
  Array.from({ length: n }, (_, i) => {
    const cost = o.base + 0.5 * (i % 4);
    const tasks = [0, 1, 2].map((k) => task(`${o.prefix}${i}-${k}`, { cost: (cost * (k + 1)) / 6, accepted: !o.reject?.(i, k), routerChecked: !!o.checked && k === 0 }));
    const u = su(`${o.prefix}${i}`, { E0: arm }, cost, tasks, {}, "cloud-first");
    return { ...u, snap: { ...u.snap, version: o.version ?? "0.3.0", share: o.share } };
  });

/** Two shares inside one routerVersion: 0.1 (1 cloud-only, 15 as-used), 0.3 (6, 6): the allocation differs and the second block is blocked. */
const withShare = (): SessionUnit[] => [
  ...e0Sessions("cloud-only", 1, { base: 6, share: 0.1, prefix: "pc" }), ...e0Sessions("as-used", 15, { base: 4, share: 0.1, prefix: "pa", reject: (i, k) => i % 5 === 0 && k === 0 }),
  ...e0Sessions("cloud-only", 6, { base: 6, share: 0.3, prefix: "qc", checked: true }), ...e0Sessions("as-used", 6, { base: 4, share: 0.3, prefix: "qa", checked: true, reject: (i, k) => i % 2 === 0 && k === 1 }),
];
/** No session carries `cloudOnlyShare`: blocks are routerVersions. */
const noShare = (): SessionUnit[] => [
  ...e0Sessions("cloud-only", 6, { base: 5, version: "0.3.0", prefix: "vc" }), ...e0Sessions("as-used", 6, { base: 3, version: "0.3.0", prefix: "va", reject: (i, k) => i === 0 && k === 2 }),
  ...e0Sessions("cloud-only", 6, { base: 5, version: "0.10.0", prefix: "wc" }), ...e0Sessions("as-used", 6, { base: 3, version: "0.10.0", prefix: "wa" }),
];
/** Sessions of the with-share fixture that E0 leaves out: x0 (its lines disagree on localMembers), y0 and y1 (the E0 arm contradicts localMembers). */
const strays = (): SessionUnit[] => [...e0Sessions("as-used", 1, { base: 4, share: 0.3, prefix: "x" }), ...e0Sessions("cloud-only", 2, { base: 4, share: 0.3, prefix: "y" })];
const leftOut = snaps({ lmDisagree: ["x0"], e0Contradict: ["y0", "y1"] });

test("e0: both allocation shapes (cloudOnlyShare in the log, none) render to router-e0.txt", () => {
  golden("router-e0", [renderE0(e0([...withShare(), ...strays()], leftOut)), "=====", renderE0(e0(noShare(), snaps()))].join("\n"));
});

test("e0: the G2 label names what the floor is applied to; the left-out line counts both causes", () => {
  const t = renderE0(e0([...withShare(), ...strays()], leftOut)).split("\n");
  assert.ok(t.some((l) => l.startsWith("as-used ≥ 0.9× cloud-only (G2's floor, applied to cloud-first as used; not the local-first vs cloud-only comparison): ")));
  assert.ok(t.includes("left out of E0: 1 sessions whose lines disagree on localMembers, 2 whose E0 arm contradicts localMembers"));
});

test("e0: a stratum whose local cost is not in $ prints `$ not measurable` with the untimed local requests, and no $ cell", () => {
  const us = [...e0Sessions("cloud-only", 5, { base: 5, prefix: "c" }), ...e0Sessions("as-used", 5, { base: 3, prefix: "a" }).map((u) => ({ ...u, exact: false, untimedLocal: 4 }))];
  const t = renderE0(e0(us, snaps())).split("\n");
  assert.ok(t.includes("$ not measurable: local cost not in $ (currency.rates); 20 local requests without durationMs"));
  assert.ok(!t.some((l) => l.startsWith("| as-used") && l.includes("$")), "no $ in a cell");
  assert.ok(!renderE0(e0(withShare(), snaps())).split("\n").some((l) => l.startsWith("$ not measurable")), "measurable: no line");
});

test("e0: the allocation line and the block lines only where the allocation is flagged; without cloudOnlyShare the log says so", () => {
  const a = renderE0(e0(withShare(), snaps())).split("\n"), b = renderE0(e0(noShare(), snaps())).split("\n");
  assert.ok(a.some((l) => l.startsWith("[allocation differs between share blocks (p = ")));
  assert.ok(a.includes("[blocked: per block the ratios of the line above]"));
  assert.ok(!a.some((l) => l.startsWith("cloudOnlyShare is not in the log")));
  assert.ok(b.includes("cloudOnlyShare is not in the log: the owner keeps it fixed during E0 (Q2); blocks are routerVersions"));
  assert.ok(!b.some((l) => l.startsWith("[allocation differs")));
});

test("e0: no E0 session is an empty-state line that does not start with `_no `", () => {
  assert.equal(renderE0(e0([], snaps())), "### E0 (cloud-only reference)\n\nE0: not measurable: no session line carries an E0 arm in the period");
});

// ---- factors
const session = (id: string, profile: string, arms: Record<string, string>, cost: number, tasks: ReturnType<typeof task>[] = []): SessionUnit => su(id, arms, cost, tasks, {}, profile);
/** Local-first sessions: E2 in three levels (6 standard, 6 small, 5 large) and E13 on the tasks, one level outside the locked list. */
const factorUnits = (): SessionUnit[] => [
  ...Array.from({ length: 6 }, (_, i) => session(`s${i}`, "local-first", { E2: "standard" }, 8 + i, [task(`s${i}a`, { cost: 4 + i, arms: { E13: "unbounded" } }), task(`s${i}b`, { cost: 4, arms: { E13: "16k" }, accepted: i % 3 !== 0 })])),
  ...Array.from({ length: 6 }, (_, i) => session(`m${i}`, "local-first", { E2: "small" }, 5 + i, [task(`m${i}a`, { cost: 2 + i, arms: { E13: "16k" }, accepted: i % 2 === 0 }), task(`m${i}b`, { cost: 3, arms: { E13: "32k" }, routerChecked: true })])),
  ...Array.from({ length: 5 }, (_, i) => session(`l${i}`, "local-first", { E2: "large" }, 12 + i, [task(`l${i}a`, { cost: 6 + i, arms: { E13: "32k" } })])),
  session("w0", "local-first", { E2: "weird" }, 3, [task("w0a")]),
  session("e0", "cloud-first", { E0: "as-used", E2: "small" }, 2),
  session("old", "local-mode", {}, 1),
];
const reviews = [{ event: "review", arms: ["E3=opus"] }, { event: "review", arms: ["E3=sonnet"] }, { event: "spawn", arms: ["E3=opus", "E13=16k"] }];

test("factors: session and child factors per stratum, an unlisted level, a review-unit factor not analysed, render to router-factors.txt", () => {
  golden("router-factors", renderFactors(factorsSection(factorUnits(), reviews)));
});

test("factors: a table whose reference level has no units says so; a factor not analysed names its unit and lines", () => {
  const t = renderFactors(factorsSection(factorUnits().filter((u) => u.snap.arms.E2 !== "standard"), reviews)).split("\n");
  assert.ok(t.includes("reference standard has no units"));
  assert.ok(t.includes("E3: unit review not analysed yet (3 lines)"));
  assert.ok(t.some((l) => l.startsWith("| weird (not in the locked FACTORS) |")));
});

test("factors: a table whose $ is not measurable prints '–' in its $ cells and its effect column", () => {
  const us = factorUnits().map((u) => (u.snap.arms.E2 === "small" ? { ...u, exact: false, untimedLocal: 1 } : u));
  const t = renderFactors(factorsSection(us, [])).split("\n");
  const row = t.find((l) => l.startsWith("| small |") && l.includes("| 6 | 6 |"));
  assert.ok(row, "small row of E2");
  const cells = row!.split("|").map((c) => c.trim());
  assert.deepEqual([cells[4], cells[5], cells[9]], ["–", "–", "–"], "$/unit, $/accepted, effect");
});

test("factors: nothing but E0 is an empty-state line that does not start with `_no `", () => {
  assert.equal(renderFactors(factorsSection([], [])), "### Factors\n\nno factor other than E0 in the period");
});
