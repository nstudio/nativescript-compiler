// Deterministic state isolation fixtures for verification runs.
// Replaces ad-hoc `--keep-data` preservation with explicit, independently restored initial-state fixtures
// (ApplicationSettings/storage, SQLite seed rows, controlled clock/seed, permission grants) whose hashes are tracked in provenance.
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { canonicalJson, hashCanonical, normalizeValue } from './normalizers.ts';

export const STATE_FIXTURE_VERSION = 1 as const;

export interface StateFixture {
	version: number;
	id: string;
	description?: string;
	/** Deterministic initial clock in ISO-8601 format (e.g. '2026-12-11T09:41:00.000Z'). */
	clockIso?: string;
	/** Deterministic PRNG seed for Math.random() overrides in verification builds. */
	randomSeed?: number;
	/** Initial ApplicationSettings / key-value storage entries restored before each build run. */
	storage?: Record<string, unknown>;
	/** Initial SQLite table rows (`{ [dbName]: { [tableName]: Row[] } }`) restored before each build run. */
	sqlite?: Record<string, Record<string, unknown[]>>;
	/** Permission grants applied before launch (`{ location: 'granted', notifications: 'denied' }`). */
	permissions?: Record<string, 'granted' | 'denied'>;
}

export interface FixtureDiff {
	domain: 'storage' | 'sqlite';
	key: string;
	detail: string;
	expected?: unknown;
	actual?: unknown;
}

export interface FixtureVerificationResult {
	ok: boolean;
	fixtureHash: string;
	diffs: FixtureDiff[];
}

/** Sanitizes and normalizes a StateFixture so credentials/secrets cannot leak into persisted fixtures. */
export function sanitizeStateFixture(fixture: StateFixture): StateFixture {
	return {
		version: fixture.version || STATE_FIXTURE_VERSION,
		id: fixture.id,
		...(fixture.description ? { description: fixture.description } : {}),
		...(fixture.clockIso ? { clockIso: fixture.clockIso } : {}),
		...(fixture.randomSeed !== undefined ? { randomSeed: fixture.randomSeed } : {}),
		...(fixture.storage ? { storage: normalizeValue(fixture.storage, { redactSecrets: true, normalizeTimestamps: false, normalizeUuids: false }) as Record<string, unknown> } : {}),
		...(fixture.sqlite ? { sqlite: normalizeValue(fixture.sqlite, { redactSecrets: true, normalizeTimestamps: false, normalizeUuids: false }) as Record<string, Record<string, unknown[]>> } : {}),
		...(fixture.permissions ? { permissions: { ...fixture.permissions } } : {}),
	};
}

export function hashStateFixture(fixture: StateFixture): string {
	return hashCanonical(sanitizeStateFixture(fixture));
}

export function loadStateFixture(filePath: string): StateFixture {
	if (!existsSync(filePath)) throw new Error(`State fixture not found: ${filePath}`);
	const parsed = JSON.parse(readFileSync(filePath, 'utf8')) as StateFixture;
	if (!parsed || typeof parsed !== 'object' || typeof parsed.id !== 'string' || !parsed.id.trim()) {
		throw new Error(`Invalid state fixture in ${filePath}: missing string 'id'`);
	}
	return sanitizeStateFixture(parsed);
}

export function saveStateFixture(filePath: string, fixture: StateFixture): string {
	const sanitized = sanitizeStateFixture(fixture);
	writeFileSync(filePath, JSON.stringify(sanitized, null, 2) + '\n');
	return hashStateFixture(sanitized);
}

/** Verifies that an observed initial or final state matches the expected fixture state. */
export function verifyStateMatchesFixture(
	expected: Pick<StateFixture, 'storage' | 'sqlite'> & { id?: string; version?: number },
	observed: { storage?: Record<string, unknown>; sqlite?: Record<string, Record<string, unknown[]>> },
): FixtureVerificationResult {
	const diffs: FixtureDiff[] = [];
	const fixtureHash = hashCanonical({ storage: expected.storage ?? {}, sqlite: expected.sqlite ?? {} });

	if (expected.storage) {
		const obs = observed.storage ?? {};
		for (const key of Object.keys(expected.storage).sort()) {
			if (!Object.hasOwn(obs, key)) {
				diffs.push({ domain: 'storage', key, detail: `Expected storage key "${key}" missing`, expected: expected.storage[key] });
			} else if (canonicalJson(expected.storage[key]) !== canonicalJson(obs[key])) {
				diffs.push({
					domain: 'storage',
					key,
					detail: `Storage key "${key}" does not match expected fixture value`,
					expected: expected.storage[key],
					actual: obs[key],
				});
			}
		}
	}

	if (expected.sqlite) {
		const obsDbMap = observed.sqlite ?? {};
		for (const db of Object.keys(expected.sqlite).sort()) {
			const expectedTables = expected.sqlite[db] ?? {};
			const obsTables = obsDbMap[db] ?? {};
			for (const table of Object.keys(expectedTables).sort()) {
				const expRows = expectedTables[table];
				const actRows = obsTables[table];
				if (actRows === undefined) {
					diffs.push({ domain: 'sqlite', key: `${db}.${table}`, detail: `Expected SQLite table "${db}.${table}" missing`, expected: expRows });
				} else if (canonicalJson(expRows) !== canonicalJson(actRows)) {
					diffs.push({
						domain: 'sqlite',
						key: `${db}.${table}`,
						detail: `SQLite table "${db}.${table}" rows do not match expected fixture`,
						expected: expRows,
						actual: actRows,
					});
				}
			}
		}
	}

	return { ok: diffs.length === 0, fixtureHash, diffs };
}
