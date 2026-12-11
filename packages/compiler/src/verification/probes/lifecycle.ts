// Lifecycle probe: compares app, page, and component lifecycle callback sequences between JS and compiled builds.
// Catches suppressed callbacks, duplicated callbacks, and out-of-order lifecycle transitions.
import { canonicalJson, normalizeValue, type NormalizeOptions } from '../normalizers.ts';
import type { TraceEvent } from '../protocol.ts';

export interface LifecycleEntry {
	seq: number;
	screen?: string;
	target: string;
	action: string;
	payload?: unknown;
}

export interface LifecycleDivergence {
	kind: 'suppressed-callback' | 'extra-callback' | 'order-mismatch' | 'payload-mismatch';
	index: number;
	screen?: string;
	detail: string;
	jsEntry?: string;
	compiledEntry?: string;
}

export interface LifecycleComparison {
	jsCount: number;
	compiledCount: number;
	ok: boolean;
	divergences: LifecycleDivergence[];
}

const labelOf = (e: LifecycleEntry) => (e.screen ? `${e.screen}:${e.target}.${e.action}` : `${e.target}.${e.action}`);

export function extractLifecycleEntries(events: readonly TraceEvent[], opts: NormalizeOptions = {}): LifecycleEntry[] {
	const out: LifecycleEntry[] = [];
	for (const ev of events) {
		if (ev.channel !== 'lifecycle' && ev.channel !== 'navigation') continue;
		out.push({
			seq: ev.seq,
			...(ev.screen ? { screen: ev.screen } : {}),
			target: ev.target ?? ev.channel,
			action: ev.action,
			...(ev.payload !== undefined ? { payload: normalizeValue(ev.payload, opts) } : {}),
		});
	}
	return out;
}

export function compareLifecycleTraces(jsEvents: readonly TraceEvent[], compiledEvents: readonly TraceEvent[], opts: NormalizeOptions = {}): LifecycleComparison {
	const js = extractLifecycleEntries(jsEvents, opts);
	const comp = extractLifecycleEntries(compiledEvents, opts);
	const divergences: LifecycleDivergence[] = [];

	const jsKeys = js.map(labelOf);
	const compKeys = comp.map(labelOf);

	// Check exact multiset / count parity first so suppressed or extra callbacks get clear classifications.
	const countMap = (items: readonly string[]) => {
		const m = new Map<string, number>();
		for (const x of items) m.set(x, (m.get(x) ?? 0) + 1);
		return m;
	};
	const jsCounts = countMap(jsKeys);
	const compCounts = countMap(compKeys);
	const allLabels = [...new Set([...jsKeys, ...compKeys])];
	let countDiverged = false;
	for (const lbl of allLabels) {
		const jc = jsCounts.get(lbl) ?? 0;
		const cc = compCounts.get(lbl) ?? 0;
		if (cc < jc) {
			countDiverged = true;
			divergences.push({
				kind: 'suppressed-callback',
				index: jsKeys.indexOf(lbl),
				detail: `Lifecycle callback ${lbl} fired ${cc} time(s) in compiled vs ${jc} in JS`,
				jsEntry: lbl,
			});
		} else if (cc > jc) {
			countDiverged = true;
			divergences.push({
				kind: 'extra-callback',
				index: compKeys.indexOf(lbl),
				detail: `Lifecycle callback ${lbl} fired ${cc} time(s) in compiled vs ${jc} in JS`,
				compiledEntry: lbl,
			});
		}
	}

	// Check sequence order and payloads.
	if (!countDiverged) {
		for (let i = 0; i < js.length; i++) {
			if (jsKeys[i] !== compKeys[i]) {
				divergences.push({
					kind: 'order-mismatch',
					index: i,
					screen: js[i].screen ?? comp[i].screen,
					detail: `Lifecycle order diverged at step #${i + 1}: JS fired ${jsKeys[i]}, compiled fired ${compKeys[i]}`,
					jsEntry: jsKeys[i],
					compiledEntry: compKeys[i],
				});
				break;
			}
			if (canonicalJson(js[i].payload) !== canonicalJson(comp[i].payload)) {
				divergences.push({
					kind: 'payload-mismatch',
					index: i,
					screen: js[i].screen ?? comp[i].screen,
					detail: `Lifecycle payload diverged at ${jsKeys[i]}`,
					jsEntry: canonicalJson(js[i].payload),
					compiledEntry: canonicalJson(comp[i].payload),
				});
			}
		}
	}

	return {
		jsCount: js.length,
		compiledCount: comp.length,
		ok: divergences.length === 0,
		divergences,
	};
}
