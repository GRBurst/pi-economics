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

