// SQLite persistence probe: compares executed write statements, bound parameters, and final table snapshots.
import { canonicalJson, normalizeString, normalizeValue, type NormalizeOptions } from '../normalizers.ts';
import type { TraceEvent } from '../protocol.ts';

export interface NormalizedSqlOp {
	seq: number;
	screen?: string;
	db: string;
	action: string;
	sql?: string;
	params?: unknown;
	rows?: unknown;
}

export interface SqliteDivergence {
	kind: 'write-count-mismatch' | 'statement-mismatch' | 'table-missing' | 'table-extra' | 'table-data-mismatch';
	db: string;
	table?: string;
	detail: string;
	jsValue?: unknown;
	compiledValue?: unknown;
}

export interface SqliteComparison {
	jsOpCount: number;
	compiledOpCount: number;
	tablesCompared: number;
	ok: boolean;
	divergences: SqliteDivergence[];
}

function normalizeSql(sql: string, opts: NormalizeOptions): string {
	return normalizeString(sql.replace(/\s+/g, ' ').trim(), opts);
}

export function extractSqliteData(events: readonly TraceEvent[], opts: NormalizeOptions = {}): {
	writes: NormalizedSqlOp[];
	snapshots: Map<string, Record<string, unknown>>;
} {
	const writes: NormalizedSqlOp[] = [];
	const snapshots = new Map<string, Record<string, unknown>>();

	for (const ev of events) {
		if (ev.channel !== 'sqlite') continue;
		const p = (ev.payload && typeof ev.payload === 'object' && !Array.isArray(ev.payload) ? ev.payload : {}) as Record<string, unknown>;
		const db = ev.target ?? (typeof p.db === 'string' ? p.db : 'default');
		const act = ev.action.toLowerCase();

		if (act === 'snapshot') {
			const tablesRaw = (p.tables && typeof p.tables === 'object' && !Array.isArray(p.tables) ? p.tables : p) as Record<string, unknown>;
			const normalizedTables: Record<string, unknown> = {};
			for (const t of Object.keys(tablesRaw).sort()) {
				normalizedTables[t] = normalizeValue(tablesRaw[t], opts);
			}
			snapshots.set(db, normalizedTables);
			continue;
		}

		const sql = typeof p.sql === 'string' ? normalizeSql(p.sql, opts) : undefined;
		const isReadOnly = act === 'select' || act === 'query' || (sql !== undefined && /^select\b/i.test(sql) && act !== 'insert' && act !== 'update' && act !== 'delete');
		if (!isReadOnly) {
			writes.push({
				seq: ev.seq,
				...(ev.screen ? { screen: ev.screen } : {}),
				db,
				action: act,
				...(sql ? { sql } : {}),
				...(Object.hasOwn(p, 'params') ? { params: normalizeValue(p.params, opts) } : {}),
				...(Object.hasOwn(p, 'rows') ? { rows: normalizeValue(p.rows, opts) } : {}),
			});
		}
	}

	return { writes, snapshots };
}

export function compareSqliteTraces(jsEvents: readonly TraceEvent[], compiledEvents: readonly TraceEvent[], opts: NormalizeOptions = {}): SqliteComparison {
	const js = extractSqliteData(jsEvents, opts);
	const comp = extractSqliteData(compiledEvents, opts);
	const divergences: SqliteDivergence[] = [];

	// Compare write statement streams per database.
	const dbs = [...new Set([...js.writes.map((w) => w.db), ...comp.writes.map((w) => w.db), ...js.snapshots.keys(), ...comp.snapshots.keys()])].sort();

	let tablesCompared = 0;
	for (const db of dbs) {
		const jw = js.writes.filter((w) => w.db === db);
		const cw = comp.writes.filter((w) => w.db === db);
		if (jw.length !== cw.length) {
			divergences.push({
				kind: 'write-count-mismatch',
				db,
				detail: `SQLite db "${db}" executed ${cw.length} write(s) in compiled vs ${jw.length} in JS`,
				jsValue: jw.length,
				compiledValue: cw.length,
			});
		}
		const n = Math.min(jw.length, cw.length);
		for (let i = 0; i < n; i++) {
			const left = { action: jw[i].action, sql: jw[i].sql, params: jw[i].params, rows: jw[i].rows };
			const right = { action: cw[i].action, sql: cw[i].sql, params: cw[i].params, rows: cw[i].rows };
			if (canonicalJson(left) !== canonicalJson(right)) {
				divergences.push({
					kind: 'statement-mismatch',
					db,
					detail: `SQLite db "${db}" write #${i + 1} differed between JS and compiled`,
					jsValue: left,
					compiledValue: right,
				});
			}
		}

		// Compare final table snapshots when present.
		const jsSnap = js.snapshots.get(db);
		const compSnap = comp.snapshots.get(db);
		if (jsSnap || compSnap) {
			const tables = [...new Set([...Object.keys(jsSnap ?? {}), ...Object.keys(compSnap ?? {})])].sort();
			for (const table of tables) {
				tablesCompared++;
				const hasJs = !!jsSnap && Object.hasOwn(jsSnap, table);
				const hasComp = !!compSnap && Object.hasOwn(compSnap, table);
				if (hasJs && !hasComp) {
					divergences.push({ kind: 'table-missing', db, table, detail: `SQLite table "${db}.${table}" missing in compiled snapshot`, jsValue: jsSnap[table] });
				} else if (!hasJs && hasComp) {
					divergences.push({ kind: 'table-extra', db, table, detail: `SQLite table "${db}.${table}" extra in compiled snapshot`, compiledValue: compSnap[table] });
				} else if (canonicalJson(jsSnap?.[table]) !== canonicalJson(compSnap?.[table])) {
					divergences.push({
						kind: 'table-data-mismatch',
						db,
						table,
						detail: `SQLite table "${db}.${table}" final rows differed between JS and compiled`,
						jsValue: jsSnap?.[table],
						compiledValue: compSnap?.[table],
					});
				}
			}
		}
	}

	return {
		jsOpCount: js.writes.length,
		compiledOpCount: comp.writes.length,
		tablesCompared,
		ok: divergences.length === 0,
		divergences,
	};
}
