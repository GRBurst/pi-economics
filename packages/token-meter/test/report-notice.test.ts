// sched NOT-1..3, NOT-10: the notice's pure parts (the newest report, its findings, the text, the seen file).
import { test } from "node:test";
import assert from "node:assert/strict";
import { findingsOf, installReportNotice, keysOf, newestReport, noticeText, parseSeen, seenText, type NoticeFs } from "../core/report-notice.ts";
import { join } from "node:path";

const report = (e17Harm: unknown) => ({ generated: "2026-12-14T06:00:00.000Z", inputs: {}, e17Harm });
const stratum = (stratum: unknown, status: unknown) => ({ stratum, status });

test("newestReport: the greatest analysis.json name by code units; .md, the seen file and foreign names never count (sched NOT-1)", () => {
  const names = [
    "2026-12-14-0600-analysis.md", "2026-12-07-0600-analysis.json", "2026-12-14-0600-analysis.json", "2026-11-30-1200-analysis.json",
    ".notice-seen.json", "notes.json", "2026-12-14-0600-analysis.json.1.tmp", "2026-12-15-0600-analysis.md",
  ];
  assert.equal(newestReport(names), "2026-12-14-0600-analysis.json");
  assert.equal(newestReport(["2026-12-14-0601-analysis.json", "2026-12-14-0600-analysis.json"]), "2026-12-14-0601-analysis.json");
  assert.equal(newestReport([".notice-seen.json", "x.md"]), undefined);
  assert.equal(newestReport([]), undefined);
});

test("findingsOf: STOP for each stratum with status stop, PAUSE for each pause unit; keys stop:<treat>:<stratum>, pause:<treat>:<unit> (sched NOT-2)", () => {
  const f = findingsOf(report({ treat: "t", strata: [stratum("small", "stop"), stratum("inert-like", "continue")], pause: [{ unit: "T12@abc1234", merged: "m" }] }));
  assert.deepEqual(f, { treat: "t", stops: ["small"], units: ["T12@abc1234"] });
  assert.deepEqual(keysOf(f), ["stop:t:small", "pause:t:T12@abc1234"], "pi-economics: finding keys");
});

test("findingsOf: statuses other than stop, an empty or absent pause, no e17Harm, unparsable input → no findings (sched NOT-2)", () => {
  for (const status of ["collecting", "continue"]) for (const pause of [[], undefined]) {
    const f = findingsOf(report({ treat: "t", strata: [stratum("small", status)], ...(pause === undefined ? {} : { pause }) }));
    assert.deepEqual(keysOf(f), [], `pi-economics: ${status} with pause ${JSON.stringify(pause)} gives a finding`);
  }
  assert.deepEqual(keysOf(findingsOf(report(undefined))), [], "pi-economics: no e17Harm gives a finding");
  assert.deepEqual(keysOf(findingsOf(undefined)), [], "pi-economics: an unparsable report gives a finding");
  assert.deepEqual(keysOf(findingsOf({ e17Harm: "x" })), [], "pi-economics: a non-object e17Harm gives a finding");
});

test("findingsOf: a missing treat reads as ?; non-string stratum and unit entries are dropped (sched NOT-2)", () => {
  const f = findingsOf(report({ strata: [stratum("small", "stop"), stratum(7, "stop")], pause: [{ unit: 5 }, { unit: "X@1234567" }] }));
  assert.deepEqual(f, { treat: "?", stops: ["small"], units: ["X@1234567"] });
  assert.deepEqual(keysOf(f), ["stop:?:small", "pause:?:X@1234567"]);
});

test("noticeText: the literal line for STOP, PAUSE (one and two merges) and both; undefined without a finding (sched NOT-3)", () => {
  const md = "/h/reports/2026-12-14-0600-analysis.md";
  const at = (f: { treat: string; stops: string[]; units: string[] }) => noticeText(f, md);
  assert.equal(at({ treat: "t", stops: ["small"], units: [] }), `pi-economics: E17 harm rule: STOP (small) — see ${md}`);
  assert.equal(at({ treat: "t", stops: ["small", "inert-like"], units: [] }), `pi-economics: E17 harm rule: STOP (small, inert-like) — see ${md}`);
  assert.equal(at({ treat: "t", stops: [], units: ["T12@abc1234"] }), `pi-economics: E17 harm rule: PAUSE FOR OWNER REVIEW (1 reverted t-arm merge: T12@abc1234) — see ${md}`);
  assert.equal(at({ treat: "t", stops: [], units: ["A@1234567", "B@7654321"] }), `pi-economics: E17 harm rule: PAUSE FOR OWNER REVIEW (2 reverted t-arm merges: A@1234567, B@7654321) — see ${md}`);
  assert.equal(at({ treat: "t", stops: ["small"], units: ["T12@abc1234"] }), `pi-economics: E17 harm rule: STOP (small); PAUSE FOR OWNER REVIEW (1 reverted t-arm merge: T12@abc1234) — see ${md}`);
  assert.equal(at({ treat: "t", stops: [], units: [] }), undefined);
});

test("seen file (sched NOT-10): a valid text gives its findings; missing, unparsable or another shape gives none (no throw)", () => {
  assert.deepEqual([...parseSeen(`{"v":1,"findings":["stop:t:small","pause:t:A@1"]}`)].sort(), ["pause:t:A@1", "stop:t:small"]);
  for (const bad of [undefined, "{", "[]", "null", `{"v":2,"findings":["stop:t:small"]}`, `{"findings":["stop:t:small"]}`, `{"v":1,"findings":[1]}`, `{"v":1,"findings":["a",1]}`, `{"v":1}`, `{"v":1,"findings":"x"}`]) {
    assert.deepEqual([...parseSeen(bad)], [], `pi-economics: ${JSON.stringify(bad)} gives findings`);
  }
});

test("seen file: seenText is the sorted unique findings by code units, one line (sched NOT-10, L3)", () => {
  assert.equal(seenText(["pause:t:a@1", "stop:t:small", "pause:t:B@1", "stop:t:small"]), `{"v":1,"findings":["pause:t:B@1","pause:t:a@1","stop:t:small"]}\n`);
  assert.equal(seenText([]), `{"v":1,"findings":[]}\n`);
});

// An in-memory port: files by path; every write and rename is recorded.
function memFs(files: Record<string, string>, opts: { failWrites?: boolean } = {}) {
  const writes: string[] = [], renames: Array<[string, string]> = [];
  const fs: NoticeFs = {
    async readdir(dir) { const names = Object.keys(files).filter((p) => p.startsWith(dir + "/") && !p.slice(dir.length + 1).includes("/")).map((p) => p.slice(dir.length + 1)); if (!names.length) throw new Error("ENOENT"); return names; },
    async readFile(f) { if (!(f in files)) throw new Error("ENOENT"); return files[f]; },
    async writeFile(f, t) { if (out.failWrites) throw new Error("EROFS"); writes.push(f); files[f] = t; },
    async rename(a, b) { renames.push([a, b]); files[b] = files[a]; delete files[a]; },
  };
  const out = { fs, files, writes, renames, failWrites: opts.failWrites ?? false };
  return out;
}
const REPORT_DIR = "/a/reports";
const STOP_REPORT = JSON.stringify({ e17Harm: { treat: "t", strata: [{ stratum: "small", status: "stop" }], pause: [] } });
const fakePiOn = () => {
  const handlers: Array<(e: unknown, ctx: any) => unknown> = [];
  return { pi: { on(name: string, h: (e: unknown, ctx: any) => unknown) { assert.equal(name, "session_start", "pi-economics: the notice registers another event"); handlers.push(h); } }, handlers };
};
/** A ctx whose notify records the calls; `read` collects every property name the handler reads. */
const ctxOf = (opts: { hasUI?: boolean; mode?: string; notify?: boolean | "throw" }) => {
  const calls: Array<[string, string]> = [], reads = new Set<string>();
  const ui = opts.notify === undefined || opts.notify === false ? {} : { notify(text: string, level: string) { if (opts.notify === "throw") throw new Error("stale ctx"); calls.push([text, level]); } };
  const ctx = new Proxy({ hasUI: opts.hasUI, mode: opts.mode, ui }, { get(t, k: string) { reads.add(k); return (t as any)[k]; } });
  return { ctx, calls, reads };
};
const SHOWN = `pi-economics: E17 harm rule: STOP (small) — see ${join(REPORT_DIR, "2026-12-14-0600-analysis.md")}`;

test("installReportNotice gate (sched NOT-4): TUI and RPC with notify show the line; JSON, print, no UI, no notify show nothing (no throw)", async () => {
  for (const [opts, shows] of [
    [{ hasUI: true, mode: "tui", notify: true }, true],
    [{ hasUI: true, mode: "rpc", notify: true }, true],
    [{ hasUI: false, mode: "tui", notify: true }, false],
    [{ hasUI: true, mode: "json", notify: true }, false],
    [{ hasUI: true, mode: "print", notify: true }, false],
    [{ hasUI: true, mode: "tui", notify: false }, false],
  ] as const) {
    const m = memFs({ [join(REPORT_DIR, "2026-12-14-0600-analysis.json")]: STOP_REPORT, [join(REPORT_DIR, "2026-12-14-0600-analysis.md")]: "md" });
    const { pi, handlers } = fakePiOn();
    const n = installReportNotice(pi, { agentDir: "/a", fs: m.fs });
    const { ctx, calls } = ctxOf(opts);
    handlers[0](undefined, ctx);
    await n.settled();
    assert.deepEqual(calls, shows ? [[SHOWN, "warning"]] : [], `pi-economics: ${JSON.stringify(opts)} shows ${calls.length} line(s)`);
  }
});

test("installReportNotice (sched NOT-6, NOT-7): a missing dir, an unreadable report, a bad JSON and a throwing notify → no throw, no line; the handler returns undefined", async () => {
  const cases: Array<Record<string, string>> = [{}, { [join(REPORT_DIR, "2026-12-14-0600-analysis.json")]: "{" }];
  for (const files of cases) {
    const { pi, handlers } = fakePiOn();
    const n = installReportNotice(pi, { agentDir: "/a", fs: memFs(files).fs });
    const { ctx, calls } = ctxOf({ hasUI: true, mode: "tui", notify: true });
    assert.equal(handlers[0](undefined, ctx), undefined, "pi-economics: the handler returns a value");
    await n.settled();
    assert.deepEqual(calls, [], "pi-economics: a line for a bad report");
  }
  const m = memFs({ [join(REPORT_DIR, "2026-12-14-0600-analysis.json")]: STOP_REPORT, [join(REPORT_DIR, "2026-12-14-0600-analysis.md")]: "md" });
  const { pi, handlers } = fakePiOn();
  const n = installReportNotice(pi, { agentDir: "/a", fs: m.fs });
  const { ctx } = ctxOf({ hasUI: true, mode: "tui", notify: "throw" });
  handlers[0](undefined, ctx);
  await n.settled();
});

test("installReportNotice reads (sched NOT-7): the ctx properties read are hasUI, mode, ui and notify only; the handler is not awaited (it returns undefined)", async () => {
  const m = memFs({ [join(REPORT_DIR, "2026-12-14-0600-analysis.json")]: STOP_REPORT, [join(REPORT_DIR, "2026-12-14-0600-analysis.md")]: "md" });
  const { pi, handlers } = fakePiOn();
  const n = installReportNotice(pi, { agentDir: "/a", fs: m.fs });
  const { ctx, reads, calls } = ctxOf({ hasUI: true, mode: "tui", notify: true });
  assert.equal(handlers[0](undefined, ctx), undefined);
  await n.settled();
  assert.deepEqual([...reads].filter((k) => !["hasUI", "mode", "ui", "notify"].includes(k)), [], "pi-economics: the notice reads another ctx property");
  assert.equal(calls.length, 1);
});

// sched NOT-5, NOT-7 (writes), NOT-10 (write): one start = one installReportNotice over a shared fs; pid 7 pins the tmp name.
const SEEN_FILE = join(REPORT_DIR, ".notice-seen.json"), TMP = join(REPORT_DIR, ".notice-seen.json.7.tmp");
const reportPair = (name: string, e17Harm: unknown) => ({ [join(REPORT_DIR, name)]: JSON.stringify({ e17Harm }), [join(REPORT_DIR, name.replace(/\.json$/, ".md"))]: "md" });
const harm = (stops: string[], units: string[]) => ({ treat: "t", strata: stops.map((s) => ({ stratum: s, status: "stop" })), pause: units.map((u) => ({ unit: u, merged: "m" })) });
async function start(m: ReturnType<typeof memFs>, opts: Parameters<typeof ctxOf>[0] = { hasUI: true, mode: "tui", notify: true }) {
  const { pi, handlers } = fakePiOn();
  const n = installReportNotice(pi, { agentDir: "/a", fs: m.fs, pid: 7 } as any);
  const { ctx, calls } = ctxOf(opts);
  handlers[0](undefined, ctx);
  await n.settled();
  return calls.map(([text]) => text);
}
const R1 = "2026-12-07-0600-analysis.json", R2 = "2026-12-14-0600-analysis.json", R3 = "2026-12-21-0600-analysis.json", R4 = "2026-12-28-0600-analysis.json";
const line = (text: string) => text;

test("state (sched NOT-5): the first start shows the line and writes the seen findings; the next start shows nothing and writes nothing", async () => {
  const m = memFs({ ...reportPair(R1, harm(["small"], [])) });
  assert.deepEqual(await start(m), [`pi-economics: E17 harm rule: STOP (small) — see ${join(REPORT_DIR, R1.replace(/\.json$/, ".md"))}`]);
  assert.equal(m.files[SEEN_FILE], seenText(["stop:t:small"]), "pi-economics: the seen file");
  m.writes.length = 0; m.renames.length = 0;
  assert.deepEqual(await start(m), [], "pi-economics: a second start shows the same findings");
  assert.deepEqual([m.writes, m.renames], [[], []], "pi-economics: a second start writes");
});

test("state (sched NOT-5): a newer report with the same findings shows nothing (dedupe by finding, not by report name)", async () => {
  const m = memFs({ ...reportPair(R1, harm(["small"], ["u1"])) });
  await start(m);
  Object.assign(m.files, reportPair(R2, harm(["small"], ["u1"])));
  assert.deepEqual(await start(m), [], "pi-economics: a newer report with the same findings shows again");
});

test("state (sched H2 replay): a scheduled report, a manual run lacking a finding, the scheduled one again: one line in all", async () => {
  const m = memFs({ ...reportPair(R1, harm(["small"], ["u1"])) });
  const shown: string[] = [];
  shown.push(...(await start(m)));
  Object.assign(m.files, reportPair(R2, harm(["small"], [])));
  shown.push(...(await start(m)));
  Object.assign(m.files, reportPair(R3, harm(["small"], ["u1"])));
  shown.push(...(await start(m)));
  assert.equal(shown.length, 1, "pi-economics: the findings are shown again after a report without them");
  assert.equal(m.files[SEEN_FILE], seenText(["pause:t:u1", "stop:t:small"]));
});

test("state (sched NOT-5): a new PAUSE unit shows one line naming only that unit; the seen file is the union of all findings", async () => {
  const m = memFs({ ...reportPair(R1, harm(["small"], ["u1"])) });
  await start(m);
  Object.assign(m.files, reportPair(R2, harm(["small"], ["u1", "u2"])));
  const shown = await start(m);
  assert.equal(shown.length, 1);
  assert.ok(shown[0].includes("PAUSE FOR OWNER REVIEW (1 reverted t-arm merge: u2)"), `pi-economics: ${shown[0]}`);
  assert.ok(!shown[0].includes("STOP") && !shown[0].includes("u1"), `pi-economics: an old finding is named: ${shown[0]}`);
  assert.equal(m.files[SEEN_FILE], seenText(["pause:t:u1", "pause:t:u2", "stop:t:small"]));
});

test("state (sched NOT-5, NOT-6): a throwing notify records nothing, so the next start with a working notify shows the line", async () => {
  const m = memFs({ ...reportPair(R1, harm(["small"], [])) });
  assert.deepEqual(await start(m, { hasUI: true, mode: "tui", notify: "throw" }), []);
  assert.equal(m.files[SEEN_FILE], undefined, "pi-economics: a finding was recorded without a notify");
  assert.equal((await start(m)).length, 1, "pi-economics: the line did not come back");
});

test("state (sched NOT-4, NOT-10): no UI, JSON mode, or a report without findings: no write", async () => {
  for (const opts of [{ hasUI: false, mode: "tui", notify: true }, { hasUI: true, mode: "json", notify: true }]) {
    const m = memFs({ ...reportPair(R1, harm(["small"], [])) });
    assert.deepEqual(await start(m, opts as any), []);
    assert.deepEqual(m.writes, [], `pi-economics: a write for ${JSON.stringify(opts)}`);
  }
  const m = memFs({ ...reportPair(R1, harm([], [])) });
  await start(m);
  assert.deepEqual(m.writes, [], "pi-economics: a write without findings");
});

test("state (sched NOT-10): a corrupt seen file counts as empty (the line shows), and a valid one is written in its place", async () => {
  for (const bad of ["{", `{"v":2,"findings":["stop:t:small"]}`, `{"v":1,"findings":[1]}`]) {
    const m = memFs({ ...reportPair(R1, harm(["small"], [])), [SEEN_FILE]: bad });
    assert.equal((await start(m)).length, 1, `pi-economics: ${bad} hides the line`);
    assert.equal(m.files[SEEN_FILE], seenText(["stop:t:small"]), `pi-economics: ${bad} is not replaced`);
  }
});

test("state (sched NOT-7 writes, NOT-10): the writes are the tmp file of this pid and its rename onto the seen file only", async () => {
  const m = memFs({ ...reportPair(R1, harm(["small"], ["u1"])) });
  await start(m);
  assert.deepEqual(m.writes, [TMP], "pi-economics: a write outside the tmp file");
  assert.deepEqual(m.renames, [[TMP, SEEN_FILE]], "pi-economics: a rename other than tmp → seen file");
});

test("state (sched NOT-6): a failing write is silent; the next start shows the line again", async () => {
  const m = memFs({ ...reportPair(R1, harm(["small"], [])) }, { failWrites: true });
  assert.equal((await start(m)).length, 1);
  assert.equal(m.files[SEEN_FILE], undefined);
  m.failWrites = false;
  assert.equal((await start(m)).length, 1, "pi-economics: the failed write hides the line");
});

test("state (sched H2, NOT-5): a finding that leaves a report and comes back is not shown again (the seen file is the union)", async () => {
  const m = memFs({ ...reportPair(R1, harm(["small"], ["u1"])) });
  const shown: string[] = [];
  shown.push(...(await start(m)));
  Object.assign(m.files, reportPair(R2, harm(["small"], ["u2"])));
  shown.push(...(await start(m)));
  Object.assign(m.files, reportPair(R3, harm(["small"], ["u1"])));
  shown.push(...(await start(m)));
  assert.equal(shown.length, 2, "pi-economics: u1 came back and was shown again");
  assert.equal(m.files[SEEN_FILE], seenText(["pause:t:u1", "pause:t:u2", "stop:t:small"]));
});
