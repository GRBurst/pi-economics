// PE-1 (router docs/outcome-log.md, "Session"): every session_start of a main session writes a `session` line, a resume or a
// reload repeats it; a reader keeps the first line per taskId (the session id), and a session whose lines disagree on
// `localMembers` is left out of E0.
import { test } from "node:test";
import assert from "node:assert/strict";
import { sessionsOf } from "../core/sessions.ts";
import { analyse, type Logs } from "../core/analyse.ts";
import { iso, MIN, T0, world } from "./world.ts";

const S = { v: 2, event: "session", profile: "cloud-first", mainModel: "anthropic/claude-opus-5-5", startSet: false, routerVersion: "0.3.0" };
const at = (m: number) => iso(T0 + m * MIN);

test("PE-1 sessionsOf: the first line per session wins, by ts; other events and lines without a session id are none", () => {
  const lines = [
    { ...S, ts: at(5), taskId: "s1", localMembers: "off", arms: ["E0=cloud-only"], mainModel: "later" },
    { ...S, ts: at(1), taskId: "s1", localMembers: "off", arms: ["E0=cloud-only"] },
    { ...S, ts: at(2), taskId: "s2" },
    { ...S, ts: at(3), taskId: "" },
    { v: 2, ts: at(0), event: "spawn", taskId: "s3", sessionId: "c1", parentSessionId: "s1" },
    null,
  ];
  const s = sessionsOf(lines);
  assert.deepEqual([...s.first.keys()].sort(), ["s1", "s2"]);
  assert.equal(s.first.get("s1")!.ts, at(1));
  assert.equal(s.first.get("s1")!.mainModel, "anthropic/claude-opus-5-5");
  assert.deepEqual(s.disagree, []);
});

test("PE-1 sessionsOf: a session whose lines disagree on localMembers is named (absent counts as a value)", () => {
  const s = sessionsOf([
    { ...S, ts: at(1), taskId: "s1", localMembers: "off" }, { ...S, ts: at(2), taskId: "s1", localMembers: "on" },
    { ...S, ts: at(3), taskId: "s2", localMembers: "on" }, { ...S, ts: at(4), taskId: "s2" },
    { ...S, ts: at(5), taskId: "s3", localMembers: "on" }, { ...S, ts: at(6), taskId: "s3", localMembers: "on" },
  ]);
  assert.deepEqual(s.disagree, ["s1", "s2"]);
  assert.equal(s.first.get("s1")!.localMembers, "off");
});

test("PE-1 quality: sessions whose session lines disagree on localMembers are a data-quality item, absent when none", () => {
  const WHAT = "sessions whose session lines disagree on localMembers (left out of E0)";
  const w: Logs = world();
  w.outcomes.push({ ...S, ts: at(1), taskId: "s1", localMembers: "off" }, { ...S, ts: at(2), taskId: "s1", localMembers: "off" });
  assert.equal(analyse(w).quality.unjoinable.find((x) => x.what === WHAT), undefined);
  w.outcomes.push({ ...S, ts: at(3), taskId: "s1", localMembers: "on" });
  assert.deepEqual(analyse(w).quality.unjoinable.find((x) => x.what === WHAT), { what: WHAT, n: 1, examples: ["s1"] });
});

test("PE-1 quality: a session whose first line is before --since is still named when a line in the period disagrees", () => {
  const WHAT = "sessions whose session lines disagree on localMembers (left out of E0)";
  const w: Logs = world();
  const day = 24 * 60 * MIN;
  w.outcomes.push({ ...S, ts: at(1), taskId: "s9", localMembers: "off" }, { ...S, ts: iso(T0 + day + MIN), taskId: "s9", localMembers: "on" });
  const q = analyse(w, { since: "2026-10-06", until: "2026-10-06" }).quality;
  assert.deepEqual(q.unjoinable.find((x) => x.what === WHAT), { what: WHAT, n: 1, examples: ["s9"] });
});
