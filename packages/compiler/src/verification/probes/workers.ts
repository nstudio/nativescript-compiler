// Worker message probe: compares Web Worker / background thread messages and causal ordering per worker.
import { canonicalJson, normalizeValue, type NormalizeOptions } from '../normalizers.ts';
import type { TraceEvent } from '../protocol.ts';

export interface WorkerMessageEntry {
	seq: number;
	worker: string;
	action: string;
	payload?: unknown;
}

export interface WorkerDivergence {
	kind: 'missing-message' | 'extra-message' | 'order-mismatch' | 'payload-mismatch';
	worker: string;
	index: number;
	detail: string;
	jsValue?: unknown;
	compiledValue?: unknown;
}

export interface WorkerComparison {
	jsCount: number;
	compiledCount: number;
	workersCompared: number;
	ok: boolean;
	divergences: WorkerDivergence[];
}

export function compareWorkerTraces(jsEvents: readonly TraceEvent[], compiledEvents: readonly TraceEvent[], opts: NormalizeOptions = {}): WorkerComparison {
	const extract = (events: readonly TraceEvent[]): WorkerMessageEntry[] =>
		events
			.filter((ev) => ev.channel === 'worker')
			.map((ev) => ({
				seq: ev.seq,
				worker: ev.target ?? 'default',
				action: ev.action,
				...(ev.payload !== undefined ? { payload: normalizeValue(ev.payload, opts) } : {}),
			}));

	const js = extract(jsEvents);
	const comp = extract(compiledEvents);
	const workers = [...new Set([...js.map((w) => w.worker), ...comp.map((w) => w.worker)])].sort();
	const divergences: WorkerDivergence[] = [];

	for (const worker of workers) {
		const jl = js.filter((w) => w.worker === worker);
		const cl = comp.filter((w) => w.worker === worker);
		const maxLen = Math.max(jl.length, cl.length);
		for (let i = 0; i < maxLen; i++) {
			const j = jl[i];
			const c = cl[i];
			if (j && !c) {
				divergences.push({
					kind: 'missing-message',
					worker,
					index: i,
					detail: `Worker "${worker}" message #${i + 1} (${j.action}) missing in compiled`,
					jsValue: j,
				});
				break;
			}
			if (!j && c) {
				divergences.push({
					kind: 'extra-message',
					worker,
					index: i,
					detail: `Worker "${worker}" emitted unexpected message #${i + 1} (${c.action}) in compiled`,
					compiledValue: c,
				});
				break;
			}
			if (j && c) {
				if (j.action !== c.action) {
					divergences.push({
						kind: 'order-mismatch',
						worker,
						index: i,
						detail: `Worker "${worker}" ordering diverged at #${i + 1}: JS=${j.action}, compiled=${c.action}`,
						jsValue: j.action,
						compiledValue: c.action,
					});
					break;
				}
				if (canonicalJson(j.payload) !== canonicalJson(c.payload)) {
					divergences.push({
						kind: 'payload-mismatch',
						worker,
						index: i,
						detail: `Worker "${worker}" message #${i + 1} (${j.action}) payload diverged`,
						jsValue: j.payload,
						compiledValue: c.payload,
					});
				}
			}
		}
	}

	return {
		jsCount: js.length,
		compiledCount: comp.length,
		workersCompared: workers.length,
		ok: divergences.length === 0,
		divergences,
	};
}
