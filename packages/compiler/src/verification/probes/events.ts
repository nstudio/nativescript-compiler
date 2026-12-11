// Event and error channel probe: verifies observable UI/domain events and error/exception parity.
// Catches dropped events, reordered events, swallowed exceptions, and unexpected compiled errors.
import { canonicalJson, normalizeValue, type NormalizeOptions } from '../normalizers.ts';
import type { TraceEvent } from '../protocol.ts';

export interface EventRecord {
	seq: number;
	channel: 'event' | 'ui' | 'error';
	screen?: string;
	target: string;
	action: string;
	payload?: unknown;
}

export interface EventDivergence {
	kind: 'missing-event' | 'extra-event' | 'order-mismatch' | 'payload-mismatch' | 'missing-error' | 'extra-error';
	channel: 'event' | 'ui' | 'error';
	index: number;
	detail: string;
	jsValue?: unknown;
	compiledValue?: unknown;
}

export interface EventComparison {
	jsEventCount: number;
	compiledEventCount: number;
	jsErrorCount: number;
	compiledErrorCount: number;
	ok: boolean;
	divergences: EventDivergence[];
}

function extractRecords(events: readonly TraceEvent[], channelSet: ReadonlySet<string>, opts: NormalizeOptions): EventRecord[] {
	const out: EventRecord[] = [];
	for (const ev of events) {
		if (!channelSet.has(ev.channel)) continue;
		out.push({
			seq: ev.seq,
			channel: ev.channel as 'event' | 'ui' | 'error',
			...(ev.screen ? { screen: ev.screen } : {}),
			target: ev.target ?? ev.channel,
			action: ev.action,
			...(ev.payload !== undefined ? { payload: normalizeValue(ev.payload, opts) } : {}),
		});
	}
	return out;
}

const keyOf = (r: EventRecord) => `${r.channel}:${r.screen ?? ''}:${r.target}.${r.action}`;

export function compareEventTraces(jsEvents: readonly TraceEvent[], compiledEvents: readonly TraceEvent[], opts: NormalizeOptions = {}): EventComparison {
	const jsEv = extractRecords(jsEvents, new Set(['event', 'ui']), opts);
	const compEv = extractRecords(compiledEvents, new Set(['event', 'ui']), opts);
	const jsErr = extractRecords(jsEvents, new Set(['error']), opts);
	const compErr = extractRecords(compiledEvents, new Set(['error']), opts);

	const divergences: EventDivergence[] = [];

	// Compare event/ui streams in order.
	const maxEv = Math.max(jsEv.length, compEv.length);
	for (let i = 0; i < maxEv; i++) {
		const j = jsEv[i];
		const c = compEv[i];
		if (j && !c) {
			divergences.push({
				kind: 'missing-event',
				channel: j.channel,
				index: i,
				detail: `Event #${i + 1} (${keyOf(j)}) emitted in JS but missing in compiled`,
				jsValue: j,
			});
			break;
		}
		if (!j && c) {
			divergences.push({
				kind: 'extra-event',
				channel: c.channel,
				index: i,
				detail: `Unexpected extra event #${i + 1} (${keyOf(c)}) emitted in compiled`,
				compiledValue: c,
			});
			break;
		}
		if (j && c) {
			if (keyOf(j) !== keyOf(c)) {
				divergences.push({
					kind: 'order-mismatch',
					channel: j.channel,
					index: i,
					detail: `Event stream diverged at #${i + 1}: JS emitted ${keyOf(j)}, compiled emitted ${keyOf(c)}`,
					jsValue: keyOf(j),
					compiledValue: keyOf(c),
				});
				break;
			}
			if (canonicalJson(j.payload) !== canonicalJson(c.payload)) {
				divergences.push({
					kind: 'payload-mismatch',
					channel: j.channel,
					index: i,
					detail: `Event payload diverged at #${i + 1} (${keyOf(j)})`,
					jsValue: j.payload,
					compiledValue: c.payload,
				});
			}
		}
	}

	// Compare error/exception streams specifically so swallowed exceptions fail clearly.
	const maxErr = Math.max(jsErr.length, compErr.length);
	for (let i = 0; i < maxErr; i++) {
		const j = jsErr[i];
		const c = compErr[i];
		if (j && !c) {
			divergences.push({
				kind: 'missing-error',
				channel: 'error',
				index: i,
				detail: `Expected error #${i + 1} (${j.target}.${j.action}) raised in JS was swallowed/omitted in compiled`,
				jsValue: j.payload ?? j.action,
			});
		} else if (!j && c) {
			divergences.push({
				kind: 'extra-error',
				channel: 'error',
				index: i,
				detail: `Unexpected error #${i + 1} (${c.target}.${c.action}) raised in compiled but not in JS`,
				compiledValue: c.payload ?? c.action,
			});
		} else if (j && c && (keyOf(j) !== keyOf(c) || canonicalJson(j.payload) !== canonicalJson(c.payload))) {
			divergences.push({
				kind: 'payload-mismatch',
				channel: 'error',
				index: i,
				detail: `Error #${i + 1} differed between JS (${keyOf(j)}) and compiled (${keyOf(c)})`,
				jsValue: { key: keyOf(j), payload: j.payload },
				compiledValue: { key: keyOf(c), payload: c.payload },
			});
		}
	}

	return {
		jsEventCount: jsEv.length,
		compiledEventCount: compEv.length,
		jsErrorCount: jsErr.length,
		compiledErrorCount: compErr.length,
		ok: divergences.length === 0,
		divergences,
	};
}
