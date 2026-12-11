// Application storage / settings probe: tracks key-value persistence (ApplicationSettings, preferences, files)
// and compares both final state and mutated keys between JS and compiled builds.
import { canonicalJson, normalizeValue, type NormalizeOptions } from '../normalizers.ts';
import type { TraceEvent } from '../protocol.ts';

export interface StorageOperation {
	seq: number;
	screen?: string;
	action: 'set' | 'remove' | 'clear' | 'snapshot';
	key?: string;
	value?: unknown;
}

export interface StorageDivergence {
	kind: 'missing-key' | 'extra-key' | 'value-mismatch';
	key: string;
	detail: string;
	jsValue?: unknown;
	compiledValue?: unknown;
}

export interface StorageComparison {
	jsOpCount: number;
	compiledOpCount: number;
	jsFinalKeys: number;
	compiledFinalKeys: number;
	ok: boolean;
	divergences: StorageDivergence[];
	jsFinalState: Record<string, unknown>;
	compiledFinalState: Record<string, unknown>;
}

export function extractStorageState(events: readonly TraceEvent[], opts: NormalizeOptions = {}): { ops: StorageOperation[]; finalState: Record<string, unknown> } {
	const ops: StorageOperation[] = [];
	let state: Record<string, unknown> = {};

	for (const ev of events) {
		if (ev.channel !== 'storage') continue;
		const act = ev.action.toLowerCase();
		const p = (ev.payload && typeof ev.payload === 'object' && !Array.isArray(ev.payload) ? ev.payload : undefined) as Record<string, unknown> | undefined;

		if (act === 'clear') {
			state = {};
			ops.push({ seq: ev.seq, ...(ev.screen ? { screen: ev.screen } : {}), action: 'clear' });
		} else if (act === 'snapshot' && p) {
			const normalized = normalizeValue(p, opts) as Record<string, unknown>;
			state = { ...normalized };
			ops.push({ seq: ev.seq, ...(ev.screen ? { screen: ev.screen } : {}), action: 'snapshot', value: normalized });
		} else if (act === 'remove' || act === 'delete') {
			const key = ev.target ?? (typeof p?.key === 'string' ? p.key : '');
			if (key) {
				delete state[key];
				ops.push({ seq: ev.seq, ...(ev.screen ? { screen: ev.screen } : {}), action: 'remove', key });
			}
		} else {
			const key = ev.target ?? (typeof p?.key === 'string' ? p.key : '');
			if (key) {
				const rawVal = p && Object.hasOwn(p, 'value') ? p.value : ev.payload;
				const val = normalizeValue(rawVal, opts, key);
				state[key] = val;
				ops.push({ seq: ev.seq, ...(ev.screen ? { screen: ev.screen } : {}), action: 'set', key, value: val });
			}
		}
	}

	const sortedState: Record<string, unknown> = {};
	for (const k of Object.keys(state).sort()) sortedState[k] = state[k];
	return { ops, finalState: sortedState };
}

export function compareStorageTraces(jsEvents: readonly TraceEvent[], compiledEvents: readonly TraceEvent[], opts: NormalizeOptions = {}): StorageComparison {
	const js = extractStorageState(jsEvents, opts);
	const comp = extractStorageState(compiledEvents, opts);
	const divergences: StorageDivergence[] = [];

	const allKeys = [...new Set([...Object.keys(js.finalState), ...Object.keys(comp.finalState)])].sort();
	for (const key of allKeys) {
		const inJs = Object.hasOwn(js.finalState, key);
		const inComp = Object.hasOwn(comp.finalState, key);
		if (inJs && !inComp) {
			divergences.push({
				kind: 'missing-key',
				key,
				detail: `Storage key "${key}" present in JS final state but missing in compiled`,
				jsValue: js.finalState[key],
			});
		} else if (!inJs && inComp) {
			divergences.push({
				kind: 'extra-key',
				key,
				detail: `Storage key "${key}" present in compiled final state but absent in JS`,
				compiledValue: comp.finalState[key],
			});
		} else if (canonicalJson(js.finalState[key]) !== canonicalJson(comp.finalState[key])) {
			divergences.push({
				kind: 'value-mismatch',
				key,
				detail: `Storage key "${key}" value differed between JS and compiled`,
				jsValue: js.finalState[key],
				compiledValue: comp.finalState[key],
			});
		}
	}

	return {
		jsOpCount: js.ops.length,
		compiledOpCount: comp.ops.length,
		jsFinalKeys: Object.keys(js.finalState).length,
		compiledFinalKeys: Object.keys(comp.finalState).length,
		ok: divergences.length === 0,
		divergences,
		jsFinalState: js.finalState,
		compiledFinalState: comp.finalState,
	};
}
