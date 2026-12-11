// Versioned workspace metadata (`.ns-workspace-schema.json`) for `platforms/compiled/{ios,android}`.
// Detects structural layout changes across compiler upgrades (schema version bumps, target/project name
// casing changes on case-insensitive APFS, nested targets/extensions, or Android package/applicationId renames)
// and cleans only the affected generated scaffolding while preserving `.ns-translation-cache.json`.
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';

export const WORKSPACE_SCHEMA_FILE = '.ns-workspace-schema.json';
export const IOS_WORKSPACE_SCHEMA_VERSION = 1;
export const ANDROID_WORKSPACE_SCHEMA_VERSION = 1;

export interface IosWorkspaceSchema {
	platform: 'ios';
	schemaVersion: number;
	projectName: string;
	nestedTargets: string[];
	extensions: string[];
}

export interface AndroidWorkspaceSchema {
	platform: 'android';
	schemaVersion: number;
	projectName: string;
	packageName: string;
	applicationId: string;
}

export type WorkspaceSchema = IosWorkspaceSchema | AndroidWorkspaceSchema;

export interface WorkspaceReconcileResult {
	refreshed: boolean;
	reasons: string[];
}

const sortedUnique = (items: readonly string[]): string[] => [...new Set(items)].sort();

function normalizeSchema(schema: WorkspaceSchema): WorkspaceSchema {
	if (schema.platform === 'ios') {
		return {
			platform: 'ios',
			schemaVersion: schema.schemaVersion,
			projectName: schema.projectName,
			nestedTargets: sortedUnique(schema.nestedTargets),
			extensions: sortedUnique(schema.extensions),
		};
	}
	return {
		platform: 'android',
		schemaVersion: schema.schemaVersion,
		projectName: schema.projectName,
		packageName: schema.packageName,
		applicationId: schema.applicationId,
	};
}

function sameList(a: readonly string[], b: readonly string[]): boolean {
	return a.length === b.length && a.every((v, i) => v === b[i]);
}

function readExistingSchema(file: string): WorkspaceSchema | null {
	if (!existsSync(file)) return null;
	try {
		const raw = JSON.parse(readFileSync(file, 'utf8')) as Partial<WorkspaceSchema>;
		if (raw.platform === 'ios' && typeof raw.schemaVersion === 'number' && typeof raw.projectName === 'string') {
			return normalizeSchema({
				platform: 'ios',
				schemaVersion: raw.schemaVersion,
				projectName: raw.projectName,
				nestedTargets: Array.isArray(raw.nestedTargets) ? raw.nestedTargets.filter((x): x is string => typeof x === 'string') : [],
				extensions: Array.isArray(raw.extensions) ? raw.extensions.filter((x): x is string => typeof x === 'string') : [],
			});
		}
		if (raw.platform === 'android' && typeof raw.schemaVersion === 'number' && typeof raw.projectName === 'string' && typeof raw.packageName === 'string' && typeof raw.applicationId === 'string') {
			return normalizeSchema({
				platform: 'android',
				schemaVersion: raw.schemaVersion,
				projectName: raw.projectName,
				packageName: raw.packageName,
				applicationId: raw.applicationId,
			});
		}
		return null;
	} catch {
		return null;
	}
}

/** Detects legacy iOS workspace directories created before `.ns-workspace-schema.json` with a conflicting project/Pod target name or casing. */
function detectLegacyIosConflict(out: string, expectedName: string): string | null {
	if (!existsSync(out)) return null;
	const entries = readdirSync(out);
	for (const entry of entries) {
		const proj = /^(.*)\.(xcodeproj|xcworkspace)$/.exec(entry);
		if (proj && proj[1] !== expectedName) {
			return `legacy ${entry} differs from projectName "${expectedName}"`;
		}
	}
	const support = join(out, 'Pods', 'Target Support Files');
	const expectedPodDir = `Pods-${expectedName}`;
	if (existsSync(support)) {
		const conflict = readdirSync(support).find((d) => d.startsWith('Pods-') && d !== expectedPodDir && d.toLowerCase() === expectedPodDir.toLowerCase());
		if (conflict) return `legacy ${conflict} differs in casing from ${expectedPodDir}`;
	}
	return null;
}

function cleanIosScaffolding(out: string): void {
	if (!existsSync(out)) return;
	for (const fixed of ['Pods', 'Podfile.lock', 'Podfile', 'project.yml', 'ns-compiled-project.json']) {
		rmSync(join(out, fixed), { recursive: true, force: true });
	}
	for (const entry of readdirSync(out)) {
		if (/\.(xcodeproj|xcworkspace)(\.previous)?$/.test(entry)) {
			rmSync(join(out, entry), { recursive: true, force: true });
		}
	}
}

function removeEmptyAncestors(dir: string, stopAt: string): void {
	let current = dir;
	while (current !== stopAt && current.startsWith(stopAt)) {
		if (!existsSync(current)) break;
		if (readdirSync(current).length > 0) break;
		rmSync(current, { recursive: true, force: true });
		current = dirname(current);
	}
}

function cleanAndroidScaffolding(out: string, prev: AndroidWorkspaceSchema | null, next: AndroidWorkspaceSchema): void {
	if (!existsSync(out)) return;
	if (prev && prev.packageName !== next.packageName) {
		const kotlinRoot = join(out, 'src', 'main', 'kotlin');
		const oldPkgDir = join(kotlinRoot, ...prev.packageName.split('.'));
		rmSync(oldPkgDir, { recursive: true, force: true });
		removeEmptyAncestors(dirname(oldPkgDir), kotlinRoot);
	}
	for (const fixed of ['settings.gradle.kts', 'build.gradle.kts', 'gradle.properties', 'proguard-rules.pro', 'plugin-manifests', 'bindings']) {
		rmSync(join(out, fixed), { recursive: true, force: true });
	}
	if (!prev || prev.schemaVersion !== next.schemaVersion || prev.projectName !== next.projectName) {
		rmSync(join(out, 'build'), { recursive: true, force: true });
	}
}

/**
 * Reconciles `out/.ns-workspace-schema.json` against `schema`.
 * - If structural invariants match: proceeds incrementally with zero cleanup.
 * - If structural invariants changed: wipes only affected generated scaffolding while preserving
 *   `.ns-translation-cache.json` and unaffected caches, updates the schema file, and logs one concise message.
 */
export function reconcileWorkspaceSchema(out: string, schema: WorkspaceSchema, say?: (message: string) => void): WorkspaceReconcileResult {
	mkdirSync(out, { recursive: true });
	const normalized = normalizeSchema(schema);
	const schemaPath = join(out, WORKSPACE_SCHEMA_FILE);
	const prev = readExistingSchema(schemaPath);
	const reasons: string[] = [];

	if (!prev) {
		if (normalized.platform === 'ios') {
			const legacy = detectLegacyIosConflict(out, normalized.projectName);
			if (legacy) reasons.push(legacy);
		}
	} else if (prev.platform !== normalized.platform) {
		reasons.push(`platform ${prev.platform} -> ${normalized.platform}`);
	} else {
		if (prev.schemaVersion !== normalized.schemaVersion) {
			reasons.push(`schemaVersion ${prev.schemaVersion} -> ${normalized.schemaVersion}`);
		}
		if (prev.projectName !== normalized.projectName) {
			reasons.push(`projectName "${prev.projectName}" -> "${normalized.projectName}"`);
		}
		if (prev.platform === 'ios' && normalized.platform === 'ios') {
			if (!sameList(prev.nestedTargets, normalized.nestedTargets)) reasons.push('nestedTargets changed');
			if (!sameList(prev.extensions, normalized.extensions)) reasons.push('extensions changed');
		}
		if (prev.platform === 'android' && normalized.platform === 'android') {
			if (prev.packageName !== normalized.packageName) {
				reasons.push(`packageName "${prev.packageName}" -> "${normalized.packageName}"`);
			}
			if (prev.applicationId !== normalized.applicationId) {
				reasons.push(`applicationId "${prev.applicationId}" -> "${normalized.applicationId}"`);
			}
		}
	}

	if (reasons.length > 0) {
		if (normalized.platform === 'ios') {
			cleanIosScaffolding(out);
		} else {
			cleanAndroidScaffolding(out, prev?.platform === 'android' ? prev : null, normalized);
		}
		say?.(`refreshed ${normalized.platform} workspace scaffolding (${reasons.join(', ')}); preserved .ns-translation-cache.json`);
	}

	const serialized = JSON.stringify(normalized, null, 2) + '\n';
	if (!existsSync(schemaPath) || readFileSync(schemaPath, 'utf8') !== serialized) {
		writeFileSync(schemaPath, serialized);
	}
	return { refreshed: reasons.length > 0, reasons };
}
