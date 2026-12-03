import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { isNonRequestKind } from "../../token-meter/core/kinds.ts";

export type Metrics = {
	req: number; errors: number; input: number; cacheRead: number; cacheWrite: number; output: number;
	costUsd: number; peakCtx: number; toolCalls: number; folds: number; edits: number;
	retryEvents: number; childSessions: number; stopReasons: Record<string, number>;
};

const jsonlFiles = (dir: string): string[] =>
	readdirSync(dir).sort().flatMap((n) => {
		const p = join(dir, n);
		return statSync(p).isDirectory() ? jsonlFiles(p) : n.endsWith(".jsonl") ? [p] : [];
	});

/**
 * Metrics from a run's session directory, children (`subagents/…`) included. Requests that ended
 * in stopReason "error" are retried failures (e.g. 429s), counted in `errors`.
 */
export function sessionMetrics(sessionDir: string): Metrics {
	const m: Metrics = { req: 0, errors: 0, input: 0, cacheRead: 0, cacheWrite: 0, output: 0, costUsd: 0, peakCtx: 0, toolCalls: 0, folds: 0, edits: 0, retryEvents: 0, childSessions: 0, stopReasons: {} };
	if (!existsSync(sessionDir)) return m;
	for (const f of jsonlFiles(sessionDir)) {
		if (/[\\/]subagents[\\/]/.test(f.slice(sessionDir.length))) m.childSessions++;
		for (const line of readFileSync(f, "utf8").split("\n")) {
			if (!line) continue;
			let o: any;
			try { o = JSON.parse(line); } catch { continue; }
			if ((o.type === "custom" || o.customType) && /retry/i.test(o.customType ?? "")) m.retryEvents++;
			const msg = o.message;
			if (!msg || msg.role !== "assistant") continue;
			m.req++;
			const u = msg.usage ?? {};
			m.input += u.input ?? 0; m.cacheRead += u.cacheRead ?? 0; m.cacheWrite += u.cacheWrite ?? 0; m.output += u.output ?? 0;
			m.costUsd += u.cost?.total ?? 0;
			m.peakCtx = Math.max(m.peakCtx, (u.input ?? 0) + (u.cacheRead ?? 0) + (u.cacheWrite ?? 0));
			m.stopReasons[msg.stopReason] = (m.stopReasons[msg.stopReason] ?? 0) + 1;
			if (msg.stopReason === "error") m.errors++;
			for (const c of msg.content ?? []) {
				if (c.type !== "toolCall") continue;
				m.toolCalls++;
				if (c.name === "context_fold") m.folds++;
				if (c.name === "edit" || c.name === "write") m.edits++;
			}
		}
	}
	m.costUsd = +m.costUsd.toFixed(3);
	return m;
}

/** A run's meter (v2, `<agentDir>/meter/*.jsonl`), the figures the process-lever report reads (redesign §10, M9). */
export type MeterMetrics = {
	requests: number; costUsd: number; compactions: number; overflows: number;
	/** Σ `durationMs` of the turn lines, in minutes: the active time a local rate is charged on (M11). */
	activeMin: number;
	/** The last levers line of each main session: states with read-back confirmed / refused, and the pe levers' effective values. */
	confirmed: number; refused: number; pe: Record<string, string | number | boolean>;
};

/** A missing meter dir (a run without token-meter, an old run) reads as all zero; unreadable lines are skipped. */
export function meterMetrics(agentDir: string): MeterMetrics {
	const m: MeterMetrics = { requests: 0, costUsd: 0, compactions: 0, overflows: 0, activeMin: 0, confirmed: 0, refused: 0, pe: {} };
	const dir = join(agentDir, "meter");
	if (!existsSync(dir)) return m;
	let ms = 0;
	const last = new Map<string, Record<string, { v: string | number | boolean; s?: string; rb?: string }>>();
	for (const f of readdirSync(dir).filter((n) => n.endsWith(".jsonl")).sort()) {
		for (const line of readFileSync(join(dir, f), "utf8").split("\n")) {
			let o: any;
			try { o = JSON.parse(line); } catch { continue; }
			if (o === null || typeof o !== "object") continue;
			if (o.kind === "levers") {
				if (o.parentSessionId === undefined && typeof o.sessionId === "string" && o.levers && typeof o.levers === "object") last.set(o.sessionId, o.levers);
				continue;
			}
			if (isNonRequestKind(o.kind)) continue; // no request: a quota-wait line (quota-wait spec R30) or another kind of token-meter's list
			m.requests++;
			if (typeof o.costUsd === "number") m.costUsd += o.costUsd;
			if (o.kind === "compaction") m.compactions++;
			if (o.errorKind === "context_overflow") m.overflows++;
			if (o.kind === "turn" && typeof o.durationMs === "number") ms += o.durationMs;
		}
	}
	for (const levers of last.values()) {
		for (const [id, st] of Object.entries(levers)) {
			if (st.rb === "confirmed") m.confirmed++;
			if (st.rb === "refused") m.refused++;
			if (st.s === "pe") m.pe[id] = st.v;
		}
	}
	m.activeMin = Math.round((ms / 60000) * 100) / 100;
	return m;
}
