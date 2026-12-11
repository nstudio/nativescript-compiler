// Application state & Verification.checkpoint() probe: verifies named business-state checkpoints
// and observable state mutations (including null vs undefined preservation and skipped setters).
import { canonicalJson, normalizeValue, type NormalizeOptions } from '../normalizers.ts';
import type { TraceEvent } from '../protocol.ts';

export interface StateEntry {
	seq: number;
	channel: 'checkpoint' | 'state';
	screen?: string;
	name: string;
	action: string;
	payload?: unknown;
}

export interface StateDivergence {
	kind: 'missing-checkpoint' | 'extra-checkpoint' | 'order-mismatch' | 'value-mismatch';
	channel: 'checkpoint' | 'state';
	name: string;
	index: number;
	detail: string;
	jsValue?: unknown;
	compiledValue?: unknown;
}

export interface StateComparison {
	jsCheckpoints: number;
	compiledCheckpoints: number;
	jsStateEvents: number;
	compiledStateEvents: number;
	ok: boolean;
	divergences: StateDivergence[];
}

function extractStateEntries(events: readonly TraceEvent[], channel: 'checkpoint' | 'state', opts: NormalizeOptions): StateEntry[] {
	return events
		.filter((ev) => ev.channel === channel)
		.map((ev) => ({
			seq: ev.seq,
			channel,
			...(ev.screen ? { screen: ev.screen } : {}),
			name: ev.target ?? ev.action,
			action: ev.action,
			...(ev.payload !== undefined ? { payload: normalizeValue(ev.payload, opts) } : {}),
		}));
}

function compareStream(
	channel: 'checkpoint' | 'state',
	js: readonly StateEntry[],
	comp: readonly StateEntry[],
	divergences: StateDivergence[],
): void {
	const maxLen = Math.max(js.length, comp.length);
	for (let i = 0; i < maxLen; i++) {
		const j = js[i];
		const c = comp[i];
		if (j && !c) {
			divergences.push({
				kind: 'missing-checkpoint',
				channel,
				name: j.name,
				index: i,
				detail: `${channel} #${i + 1} "${j.name}" reached in JS but missing in compiled`,
				jsValue: j.payload,
			});
			break;
		}
		if (!j && c) {
			divergences.push({
				kind: 'extra-checkpoint',
				channel,
				name: c.name,
				index: i,
				detail: `Unexpected ${channel} #${i + 1} "${c.name}" reached in compiled`,
				compiledValue: c.payload,
			});
			break;
		}
		if (j && c) {
			if (j.name !== c.name || j.action !== c.action) {
				divergences.push({
					kind: 'order-mismatch',
					channel,
					name: j.name,
					index: i,
					detail: `${channel} sequence diverged at #${i + 1}: JS="${j.name}" (${j.action}) vs compiled="${c.name}" (${c.action})`,
					jsValue: `${j.name}:${j.action}`,
					compiledValue: `${c.name}:${c.action}`,
				});
				break;
			}
			if (canonicalJson(j.payload) !== canonicalJson(c.payload)) {
				divergences.push({
					kind: 'value-mismatch',
					channel,
					name: j.name,
					index: i,
					detail: `${channel} "${j.name}" payload differed between JS and compiled`,
					jsValue: j.payload,
					compiledValue: c.payload,
				});
			}
		}
	}
}

export function compareStateTraces(jsEvents: readonly TraceEvent[], compiledEvents: readonly TraceEvent[], opts: NormalizeOptions = {}): StateComparison {
	const jsCp = extractStateEntries(jsEvents, 'checkpoint', opts);
	const compCp = extractStateEntries(compiledEvents, 'checkpoint', opts);
	const jsState = extractStateEntries(jsEvents, 'state', opts);
	const compState = extractStateEntries(compiledEvents, 'state', opts);
	const divergences: StateDivergence[] = [];

	compareStream('checkpoint', jsCp, compCp, divergences);
	compareStream('state', jsState, compState, divergences);

	return {
		jsCheckpoints: jsCp.length,
		compiledCheckpoints: compCp.length,
		jsStateEvents: jsState.length,
		compiledStateEvents: compState.length,
		ok: divergences.length === 0,
		divergences,
	};
}
