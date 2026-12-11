// Network side-effect probe: extracts and compares observable HTTP requests/responses across JS and compiled traces.
// Detects duplicate requests, missing requests, unexpected requests, and method/URL/header/body/status divergences.
import { canonicalJson, normalizeHeaders, normalizeUrl, normalizeValue, type NormalizeOptions } from '../normalizers.ts';
import type { TraceEvent } from '../protocol.ts';

export interface NormalizedNetworkCall {
	seq: number;
	screen?: string;
	method: string;
	url: string;
	headers: Record<string, string>;
	body?: unknown;
	status?: number;
}

export interface NetworkDivergence {
	kind: 'duplicate-request' | 'missing-request' | 'extra-request' | 'payload-mismatch' | 'header-mismatch' | 'status-mismatch';
	endpoint: string;
	screen?: string;
	detail: string;
	jsCount?: number;
	compiledCount?: number;
	jsValue?: unknown;
	compiledValue?: unknown;
}

export interface NetworkComparison {
	jsCount: number;
	compiledCount: number;
	matched: number;
	ok: boolean;
	divergences: NetworkDivergence[];
}

export function extractNetworkCalls(events: readonly TraceEvent[], opts: NormalizeOptions = {}): NormalizedNetworkCall[] {
	const out: NormalizedNetworkCall[] = [];
	for (const ev of events) {
		if (ev.channel !== 'network') continue;
		const p = (ev.payload && typeof ev.payload === 'object' && !Array.isArray(ev.payload) ? ev.payload : {}) as Record<string, unknown>;
		const method = String(p.method ?? (ev.action !== 'request' && ev.action !== 'response' ? ev.action : 'GET')).toUpperCase();
		const rawUrl = typeof p.url === 'string' ? p.url : (ev.target ?? '');
		const url = normalizeUrl(rawUrl, opts);
		const headers = normalizeHeaders(p.headers as Record<string, unknown> | undefined, opts);
		const body = Object.hasOwn(p, 'body') ? normalizeValue(p.body, opts) : undefined;
		const status = typeof p.status === 'number' && Number.isFinite(p.status) ? p.status : undefined;
		out.push({
			seq: ev.seq,
			...(ev.screen ? { screen: ev.screen } : {}),
			method,
			url,
			headers,
			...(body !== undefined ? { body } : {}),
			...(status !== undefined ? { status } : {}),
		});
	}
	return out;
}

export function compareNetworkTraces(jsEvents: readonly TraceEvent[], compiledEvents: readonly TraceEvent[], opts: NormalizeOptions = {}): NetworkComparison {
	const jsCalls = extractNetworkCalls(jsEvents, opts);
	const compCalls = extractNetworkCalls(compiledEvents, opts);
	const divergences: NetworkDivergence[] = [];

	const group = (calls: readonly NormalizedNetworkCall[]) => {
		const map = new Map<string, NormalizedNetworkCall[]>();
		for (const c of calls) {
			const key = `${c.method} ${c.url}`;
			const bucket = map.get(key);
			if (bucket) bucket.push(c);
			else map.set(key, [c]);
		}
		return map;
	};

	const jsByEndpoint = group(jsCalls);
	const compByEndpoint = group(compCalls);
	const allEndpoints = [...new Set([...jsByEndpoint.keys(), ...compByEndpoint.keys()])].sort();

	let matched = 0;
	for (const endpoint of allEndpoints) {
		const jsList = jsByEndpoint.get(endpoint) ?? [];
		const compList = compByEndpoint.get(endpoint) ?? [];

		if (jsList.length > 0 && compList.length === 0) {
			divergences.push({
				kind: 'missing-request',
				endpoint,
				screen: jsList[0].screen,
				detail: `JS performed ${jsList.length} request(s) to ${endpoint}, but compiled performed 0`,
				jsCount: jsList.length,
				compiledCount: 0,
			});
			continue;
		}
		if (jsList.length === 0 && compList.length > 0) {
			divergences.push({
				kind: 'extra-request',
				endpoint,
				screen: compList[0].screen,
				detail: `Compiled performed ${compList.length} unexpected request(s) to ${endpoint} not seen in JS`,
				jsCount: 0,
				compiledCount: compList.length,
			});
			continue;
		}
		if (compList.length > jsList.length) {
			divergences.push({
				kind: 'duplicate-request',
				endpoint,
				screen: compList[0].screen ?? jsList[0].screen,
				detail: `Compiled sent ${compList.length} request(s) to ${endpoint} vs JS ${jsList.length} (duplicate side effect)`,
				jsCount: jsList.length,
				compiledCount: compList.length,
			});
		} else if (compList.length < jsList.length) {
			divergences.push({
				kind: 'missing-request',
				endpoint,
				screen: jsList[0].screen,
				detail: `Compiled sent only ${compList.length} request(s) to ${endpoint} vs JS ${jsList.length}`,
				jsCount: jsList.length,
				compiledCount: compList.length,
			});
		}

		const pairCount = Math.min(jsList.length, compList.length);
		for (let i = 0; i < pairCount; i++) {
			const jc = jsList[i];
			const cc = compList[i];
			let pairOk = true;
			if (canonicalJson(jc.body) !== canonicalJson(cc.body)) {
				pairOk = false;
				divergences.push({
					kind: 'payload-mismatch',
					endpoint,
					screen: cc.screen ?? jc.screen,
					detail: `Request #${i + 1} body for ${endpoint} differed between JS and compiled`,
					jsValue: jc.body,
					compiledValue: cc.body,
				});
			}
			if (canonicalJson(jc.headers) !== canonicalJson(cc.headers)) {
				pairOk = false;
				divergences.push({
					kind: 'header-mismatch',
					endpoint,
					screen: cc.screen ?? jc.screen,
					detail: `Request #${i + 1} headers for ${endpoint} differed between JS and compiled`,
					jsValue: jc.headers,
					compiledValue: cc.headers,
				});
			}
			if (jc.status !== undefined && cc.status !== undefined && jc.status !== cc.status) {
				pairOk = false;
				divergences.push({
					kind: 'status-mismatch',
					endpoint,
					screen: cc.screen ?? jc.screen,
					detail: `Request #${i + 1} status for ${endpoint} differed: JS ${jc.status} vs compiled ${cc.status}`,
					jsValue: jc.status,
					compiledValue: cc.status,
				});
			}
			if (pairOk) matched++;
		}
	}

	return {
		jsCount: jsCalls.length,
		compiledCount: compCalls.length,
		matched,
		ok: divergences.length === 0,
		divergences,
	};
}
