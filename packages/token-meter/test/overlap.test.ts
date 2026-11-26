// PA1-11 (R24): the sessions that are in both a router factor and a pi-economics design.
import { test } from "node:test";
import assert from "node:assert/strict";
import { overlap } from "../core/analyse/overlap.ts";
import { type Snapshots } from "../core/analyse/router-sessions.ts";
import { assignment, T0 } from "./world.ts";

const snap = (id: string, arms: Record<string, string>) => ({ id, ts: "", profile: "cloud-first", version: "0.3.0", arms });
const snaps = (...s: ReturnType<typeof snap>[]): Snapshots => ({ sessions: s, armsDisagree: [], lmDisagree: [], e0Contradict: [], malformed: 0 });

test("overlap: sessions per (factor=level, design, arm), each session once", () => {
  const rows = overlap(snaps(snap("a", { E0: "as-used", E2: "small" }), snap("b", { E0: "as-used" }), snap("c", { E0: "cloud-only" })),
    [assignment("a", "------", T0), assignment("b", "------", T0), assignment("c", "++++++", T0)]);
  assert.deepEqual(rows, [
    { arm: "E0=as-used", design: "v2", designArm: "------", sessions: 2 },
    { arm: "E0=cloud-only", design: "v2", designArm: "++++++", sessions: 1 },
    { arm: "E2=small", design: "v2", designArm: "------", sessions: 1 },
  ]);
});

test("overlap: a duplicate assignment row counts once; eligible:false and rows without a string arm are skipped", () => {
  const dup = [assignment("a", "---", T0), assignment("a", "---", T0 + 1), { ...assignment("b", "---", T0), eligible: false }, { ...assignment("c", "---", T0), arm: 7 }];
  assert.deepEqual(overlap(snaps(snap("a", { E0: "x" }), snap("b", { E0: "x" }), snap("c", { E0: "x" })), dup), [{ arm: "E0=x", design: "v4", designArm: "---", sessions: 1 }]);
});

test("overlap: a v1 row without `design` is counted under the design its arm length names", () => {
  const rows = overlap(snaps(snap("a", { E0: "x" })), [assignment("a", "-----", T0)]);
  assert.deepEqual(rows.map((r) => r.design), ["v1"]);
});

test("overlap: a session without a snapshot (X_arms, unknown) or without an assignment is in no row; none at all is an empty list", () => {
  assert.deepEqual(overlap(snaps(snap("a", { E0: "x" })), [assignment("zzz", "---", T0)]), []);
  assert.deepEqual(overlap(snaps(), []), []);
});
