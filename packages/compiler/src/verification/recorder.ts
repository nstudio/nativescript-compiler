// Deterministic application session recorder.
// Captures portable interaction scripts, controlled clock/PRNG seed, sanitized external network response fixtures,
// initial state fixtures, and reference behavioral traces — while strictly redacting secrets/tokens/PII.
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { hashCanonical, normalizeHeaders, normalizeTraceEvent, normalizeUrl, normalizeValue } from './normalizers.ts';
import type { BehavioralTrace, TraceEvent } from './protocol.ts';
import { sanitizeStateFixture, type StateFixture } from './isolation.ts';
import type { VerificationProvenance } from './manifest.ts';

export const SESSION_SCHEMA_VERSION = 1 as const;

export type VerifyStep = [string, ...(string | number)[]];

export interface RecordedScreen {
	name: string;
	steps: VerifyStep[];
	/** Optional platform-specific step overrides when iOS and Android coordinates/selectors differ. */
	platformOverrides?: {
		ios?: VerifyStep[];
		android?: VerifyStep[];
	};
}

/** Sanitized external network fixture (replays external server input, never replaces compiled app logic). */
export interface RecordedNetworkFixture {
	method: string;
	url: string;
	status: number;
	requestHeaders?: Record<string, string>;
	requestBody?: unknown;
	responseHeaders?: Record<string, string>;
	responseBody?: unknown;
}

export interface VerificationSession {
	schemaVersion: number;
	id: string;
	recordedAt: string;
	platform: 'ios' | 'android';
	/** Controlled clock timestamp used during recording/replay. */
	clockIso?: string;
	/** Seed used for deterministic Math.random() replay. */
	randomSeed?: number;
	/** Independently restored initial state fixture (storage/SQLite/permissions). */
	initialState?: StateFixture;
	/** Sanitized external network fixtures captured during the session. */
	networkFixtures: RecordedNetworkFixture[];
	/** Portable interaction screens. */
	screens: RecordedScreen[];
	/** Normalized reference behavioral trace from the JS recording run. */
	referenceTrace: TraceEvent[];
	/** Optional provenance metadata captured at recording time. */
	provenance?: VerificationProvenance;
	/** Canonical SHA-256 digest of the session payload (excluding recordedAt). */
	contentHash: string;
}

export interface RecordSessionInput {
	id: string;
	platform: 'ios' | 'android';
	screens: readonly RecordedScreen[];
	jsTrace?: BehavioralTrace;
	clockIso?: string;
	randomSeed?: number;
	initialState?: StateFixture;
	networkFixtures?: readonly RecordedNetworkFixture[];
	provenance?: VerificationProvenance;
}

/** Extracts sanitized external network fixtures from a captured JS behavioral trace. */
export function extractNetworkFixturesFromTrace(events: readonly TraceEvent[]): RecordedNetworkFixture[] {
	const fixtures: RecordedNetworkFixture[] = [];
	for (const ev of events) {
		if (ev.channel !== 'network') continue;
		const p = (ev.payload && typeof ev.payload === 'object' && !Array.isArray(ev.payload) ? ev.payload : {}) as Record<string, unknown>;
		const method = String(p.method ?? 'GET').toUpperCase();
		const url = normalizeUrl(typeof p.url === 'string' ? p.url : (ev.target ?? ''), { redactSecrets: true });
		if (!url) continue;
		const status = typeof p.status === 'number' && Number.isFinite(p.status) ? p.status : 200;
		const requestHeaders = normalizeHeaders(p.headers as Record<string, unknown> | undefined, { redactSecrets: true });
		const responseHeaders = normalizeHeaders(p.responseHeaders as Record<string, unknown> | undefined, { redactSecrets: true });
		fixtures.push({
			method,
			url,
			status,
			...(Object.keys(requestHeaders).length ? { requestHeaders } : {}),
			...(Object.hasOwn(p, 'body') ? { requestBody: normalizeValue(p.body, { redactSecrets: true }) } : {}),
			...(Object.keys(responseHeaders).length ? { responseHeaders } : {}),
			...(Object.hasOwn(p, 'responseBody') ? { responseBody: normalizeValue(p.responseBody, { redactSecrets: true }) } : {}),
		});
	}
	return fixtures;
}

/** Records a sanitized, deterministic VerificationSession artifact from a JS run. */
export function createVerificationSession(input: RecordSessionInput): VerificationSession {
	const sanitizedTrace = (input.jsTrace?.events ?? []).map((ev) => normalizeTraceEvent(ev, { redactSecrets: true }));
	const extractedFixtures = input.networkFixtures
		? input.networkFixtures.map((f) => ({
				method: f.method.toUpperCase(),
				url: normalizeUrl(f.url, { redactSecrets: true }),
				status: f.status,
				...(f.requestHeaders ? { requestHeaders: normalizeHeaders(f.requestHeaders, { redactSecrets: true }) } : {}),
				...(f.requestBody !== undefined ? { requestBody: normalizeValue(f.requestBody, { redactSecrets: true }) } : {}),
				...(f.responseHeaders ? { responseHeaders: normalizeHeaders(f.responseHeaders, { redactSecrets: true }) } : {}),
				...(f.responseBody !== undefined ? { responseBody: normalizeValue(f.responseBody, { redactSecrets: true }) } : {}),
			}))
		: extractNetworkFixturesFromTrace(input.jsTrace?.events ?? []);

	const initialState = input.initialState ? sanitizeStateFixture(input.initialState) : undefined;
	const screens: RecordedScreen[] = input.screens.map((s) => ({
		name: s.name,
		steps: s.steps.map((st) => [...st] as VerifyStep),
		...(s.platformOverrides ? { platformOverrides: s.platformOverrides } : {}),
	}));

	const bodyForHash = {
		schemaVersion: SESSION_SCHEMA_VERSION,
		id: input.id,
		platform: input.platform,
		clockIso: input.clockIso,
		randomSeed: input.randomSeed,
		initialState,
		networkFixtures: extractedFixtures,
		screens,
		referenceTrace: sanitizedTrace,
	};

	return {
		schemaVersion: SESSION_SCHEMA_VERSION,
		id: input.id,
		recordedAt: new Date().toISOString(),
		platform: input.platform,
		...(input.clockIso ? { clockIso: input.clockIso } : {}),
		...(input.randomSeed !== undefined ? { randomSeed: input.randomSeed } : {}),
		...(initialState ? { initialState } : {}),
		networkFixtures: extractedFixtures,
		screens,
		referenceTrace: sanitizedTrace,
		...(input.provenance ? { provenance: input.provenance } : {}),
		contentHash: hashCanonical(bodyForHash),
	};
}

export function saveVerificationSession(filePath: string, session: VerificationSession): void {
	writeFileSync(filePath, JSON.stringify(session, null, 2) + '\n');
}

export function loadVerificationSession(filePath: string): VerificationSession {
	if (!existsSync(filePath)) throw new Error(`Verification session file not found: ${filePath}`);
	const parsed = JSON.parse(readFileSync(filePath, 'utf8')) as VerificationSession;
	if (!parsed || typeof parsed !== 'object' || parsed.schemaVersion !== SESSION_SCHEMA_VERSION) {
		throw new Error(`Unsupported or corrupt verification session in ${filePath}`);
	}
	if (!Array.isArray(parsed.screens) || parsed.screens.length === 0) {
		throw new Error(`Verification session ${filePath} contains no screens`);
	}
	return parsed;
}
