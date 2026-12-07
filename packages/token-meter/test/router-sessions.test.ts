// PA1-1 (snapshot, exclusions) and the parent-link tree (PA1-2a, b): the session facts every router section starts from.
import { test } from "node:test";
import assert from "node:assert/strict";
import { parseArms, snapshots, treeOf } from "../core/analyse/router-sessions.ts";
import { iso, MIN, T0 } from "./world.ts";

const at = (m: number) => iso(T0 + m * MIN);
const S = { v: 2, event: "session", profile: "cloud-first", mainModel: "m", startSet: false, routerVersion: "0.3.0" };
const sess = (id: string, m: number, extra: Record<string, unknown> = {}) => ({ ...S, ts: at(m), taskId: id, ...extra });
const ids = (xs: Array<{ id: string }>) => xs.map((x) => x.id).sort();

test("snapshot: of two session lines the first by ts gives arms, profile, version", () => {
  const s = snapshots([
    sess("a", 9, { arms: ["E0=cloud-only"], localMembers: "on", routerVersion: "0.4.0", profile: "local-first" }),
    sess("a", 1, { arms: ["E0=cloud-only"], localMembers: "off" }),
  ]);
  assert.equal(s.sessions.length, 1);
  assert.deepEqual(s.sessions[0], { id: "a", ts: at(1), profile: "cloud-first", version: "0.3.0", localMembers: "off", share: undefined, arms: { E0: "cloud-only" } });
});

test("snapshot: sessions whose lines disagree on arms are left out of every table and counted (X_arms)", () => {
  const s = snapshots([sess("a", 1, { arms: ["E0=cloud-only"] }), sess("a", 2, { arms: ["E0=as-used"] }), sess("b", 1, { arms: ["E0=as-used"] }), sess("b", 2, { arms: ["E0=as-used"] })]);
  assert.deepEqual(s.armsDisagree, ["a"]);
  assert.deepEqual(ids(s.sessions), ["b"]);
});

test("snapshot: localMembers disagreement and a contradicting E0 arm are counted apart (X_lm, X_e0)", () => {
  const s = snapshots([
    sess("lm", 1, { arms: ["E0=cloud-only"], localMembers: "off" }), sess("lm", 2, { arms: ["E0=cloud-only"], localMembers: "on" }),
    sess("bad1", 1, { arms: ["E0=cloud-only"], localMembers: "on" }),
    sess("bad2", 1, { arms: ["E0=as-used"], localMembers: "off" }),
    sess("ok1", 1, { arms: ["E0=cloud-only"], localMembers: "off" }),
    sess("ok2", 1, { arms: ["E0=as-used"], localMembers: "on" }),
  ]);
  assert.deepEqual(s.lmDisagree, ["lm"]);
  assert.deepEqual(s.e0Contradict, ["bad1", "bad2"]);
});

test("snapshot: malformed arms entries are counted and skipped; a non-array arms is empty", () => {
  assert.deepEqual(parseArms(["E2=on", "E3", "=x", "E4=", "E5=a=b"]), { arms: { E2: "on", E5: "a=b" }, malformed: 3 });
  assert.deepEqual(parseArms("E2=on"), { arms: {}, malformed: 0 });
  assert.deepEqual(parseArms(undefined), { arms: {}, malformed: 0 });
  assert.equal(snapshots([sess("a", 1, { arms: ["E2", "E3=on"] })]).malformed, 1);
});

test("snapshot: a session without arms lists no factor; legacy local mode is in no E0 row and lists nothing", () => {
  const s = snapshots([sess("a", 1), sess("b", 1, { profile: "local-mode" })]);
  assert.deepEqual(s.sessions.map((x) => x.arms), [{}, {}]);
  assert.equal(s.sessions.find((x) => x.id === "b")!.profile, "local-mode");
  assert.deepEqual(s.e0Contradict, []);
});

// Router 0.6.0 (PE-4): `mode: "local"` is the local-first profile, so its session line carries arms and no localMembers and enters the tables.
test("snapshot: a mode local session of router 0.6.0 is local-first, lists its arms and enters the tables", () => {
  const s = snapshots([sess("m", 1, { profile: "local-first", routerVersion: "0.6.0", arms: ["E2=small", "E13=16k"] })]);
  assert.deepEqual(s.sessions[0], { id: "m", ts: at(1), profile: "local-first", version: "0.6.0", localMembers: undefined, share: undefined, arms: { E2: "small", E13: "16k" } });
});

test("snapshot: taken over the outcomes it is given: a first line before the period is kept (the caller passes all of them)", () => {
  const all = [sess("a", -60 * 24 * 5, { arms: ["E0=cloud-only"], localMembers: "off" }), sess("a", 5, { arms: ["E0=cloud-only"], localMembers: "off" })];
  assert.equal(snapshots(all).sessions[0].ts, at(-60 * 24 * 5));
});

test("snapshot: cloudOnlyShare is the share when a finite number in [0, 1]; absent, a string, NaN or outside is none", () => {
  const share = (v: unknown) => snapshots([sess("a", 1, { arms: ["E0=as-used"], cloudOnlyShare: v })]).sessions[0].share;
  assert.equal(share(0.1), 0.1);
  assert.equal(share(0), 0);
  assert.equal(share(1), 1);
  for (const bad of ["0.1", 1.5, -0.1, NaN, null, undefined]) assert.equal(share(bad), undefined, String(bad));
});

test("snapshot: no profile prints as (none); the version of a line without routerVersion is –", () => {
  const s = snapshots([{ event: "session", ts: at(1), taskId: "a" }]).sessions[0];
  assert.equal(s.profile, "(none)");
  assert.equal(s.version, "–");
});

const m = (sessionId: string, parentSessionId?: string) => ({ ts: at(1), sessionId, kind: "turn", ...(parentSessionId ? { parentSessionId } : {}) });
const sp = (child: string, parent: string, extra: Record<string, unknown> = {}) => ({ v: 2, event: "spawn", ts: at(1), taskId: `t-${child}`, sessionId: child, parentSessionId: parent, ...extra });

test("session tree: a grandchild's root is the main session (links from the whole meter and from spawn lines)", () => {
  const t = treeOf([m("c"), m("g", "c"), m("main")], [sp("c", "main")]);
  assert.equal(t.root("g"), "main");
  assert.equal(t.root("c"), "main");
  assert.equal(t.root("main"), "main");
  assert.equal(t.root("unknown"), "unknown");
  assert.deepEqual(t.chain("g"), ["g", "c", "main"]);
});

test("session tree: a forced spawn's child and everything below it is in the forced subtree; its siblings are not", () => {
  const t = treeOf([m("g", "c"), m("ok", "main")], [sp("c", "main", { forced: true }), sp("ok", "main", { forced: false }), sp("tk", "main", { forced: true, ticket: "merge" })]);
  assert.deepEqual([...t.forced].sort(), ["c", "tk"]);
  assert.equal(t.inForced("g"), true);
  assert.equal(t.inForced("c"), true);
  assert.equal(t.inForced("ok"), false);
  assert.equal(t.inForced("main"), false);
});

test("session tree: a cycle or a chain deeper than 64 resolves to the id itself", () => {
  const cyc = treeOf([m("a", "b"), m("b", "a")], []);
  assert.equal(cyc.root("a"), "a");
  assert.ok(cyc.chain("a").length <= 3);
  const deep = treeOf(Array.from({ length: 70 }, (_, i) => m(`n${i}`, `n${i + 1}`)), []);
  assert.equal(deep.root("n0"), "n0");
  assert.equal(treeOf(Array.from({ length: 10 }, (_, i) => m(`n${i}`, `n${i + 1}`)), []).root("n0"), "n10");
});
