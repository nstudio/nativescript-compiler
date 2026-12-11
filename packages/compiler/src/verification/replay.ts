// Deterministic replay engine for recorded VerificationSession artifacts.
// Resolves portable scenarios for the target platform (iOS or Android), matches sanitized external network fixtures,
// and compares replayed behavioral traces against recorded reference traces.
import { compareBehavioralTraces, type BehavioralComparison } from './comparator.ts';
import { normalizeUrl, type NormalizeOptions } from './normalizers.ts';
import { TRACE_PROTOCOL_VERSION, type BehavioralTrace } from './protocol.ts';
import type { RecordedNetworkFixture, VerificationSession, VerifyStep } from './recorder.ts';
import type { StateFixture } from './isolation.ts';

export interface ResolvedReplayPlan {
	sessionId: string;
	platform: 'ios' | 'android';
	clockIso?: string;
	randomSeed?: number;
	initialState?: StateFixture;
	networkFixtures: RecordedNetworkFixture[];
	screens: Array<{ name: string; steps: VerifyStep[] }>;
}

/** Resolves a recorded session for execution on `platform`, applying platform-specific step overrides when present. */
export function resolveSessionForPlatform(session: VerificationSession, platform: 'ios' | 'android'): ResolvedReplayPlan {
	const screens = session.screens.map((s) => {
		const override = s.platformOverrides?.[platform];
		return {
			name: s.name,
			steps: (override ?? s.steps).map((st) => [...st] as VerifyStep),
		};
	});
	return {
		sessionId: session.id,
		platform,
		...(session.clockIso ? { clockIso: session.clockIso } : {}),
		...(session.randomSeed !== undefined ? { randomSeed: session.randomSeed } : {}),
		...(session.initialState ? { initialState: session.initialState } : {}),
		networkFixtures: session.networkFixtures,
		screens,
	};
}

/**
 * Deterministic FIFO fixture matcher for replaying external network inputs without touching production services.
 * Consumes fixtures in order per `(method, normalizedUrl)` so repeated calls receive their corresponding recorded responses.
 */
export class NetworkFixtureReplayer {
	private readonly queues = new Map<string, RecordedNetworkFixture[]>();
	private readonly unmatched: Array<{ method: string; url: string }> = [];

	constructor(fixtures: readonly RecordedNetworkFixture[]) {
		for (const f of fixtures) {
			const key = `${f.method.toUpperCase()} ${normalizeUrl(f.url, { redactSecrets: true })}`;
			const q = this.queues.get(key);
			if (q) q.push(f);
			else this.queues.set(key, [f]);
		}
	}

	next(method: string, url: string): RecordedNetworkFixture | null {
		const normUrl = normalizeUrl(url, { redactSecrets: true });
		const key = `${method.toUpperCase()} ${normUrl}`;
		const q = this.queues.get(key);
		if (!q || q.length === 0) {
			this.unmatched.push({ method: method.toUpperCase(), url: normUrl });
			return null;
		}
		return q.shift()!;
	}

	remainingCount(): number {
		let total = 0;
		for (const q of this.queues.values()) total += q.length;
		return total;
	}

	getUnmatchedRequests(): ReadonlyArray<{ method: string; url: string }> {
		return this.unmatched;
	}
}

/** Compares a replayed compiled behavioral trace directly against a recorded VerificationSession's JS reference trace. */
export function compareReplayAgainstSession(
	session: VerificationSession,
	compiledTrace: BehavioralTrace,
	opts: NormalizeOptions = {},
): BehavioralComparison {
	const jsReference: BehavioralTrace = {
		protocolVersion: TRACE_PROTOCOL_VERSION,
		build: 'js',
		platform: session.platform,
		events: session.referenceTrace,
		parseErrors: [],
	};
	return compareBehavioralTraces(jsReference, compiledTrace, opts);
}
