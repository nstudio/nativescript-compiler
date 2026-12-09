// Incremental per-module translation cache keyed by compiler version, platform, build options,
// source content hash, and dependency content hashes. Verifies on-disk output integrity so stale
// or hand-edited generated files are never reused blindly.
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { writeIfChanged } from './mirror.ts';

export const TRANSLATION_CACHE_SCHEMA = 1;

/** Reads the compiler package version for cache invalidation across compiler upgrades. */
export function readCompilerVersion(packageRoot: string): string {
	try {
		const pkg = JSON.parse(readFileSync(join(packageRoot, 'package.json'), 'utf8')) as { version?: unknown };
		if (typeof pkg.version === 'string' && pkg.version) return pkg.version;
	} catch {}
	return 'dev';
}

/**
 * Reads a content-aware compiler fingerprint (`<version>+<buildId>` when `dist/build-id.txt` is present),
 * so local tarball rebuilds at the same package version automatically invalidate stale cached outputs.
 */
export function readCompilerFingerprint(packageRoot: string): string {
	const version = readCompilerVersion(packageRoot);
	try {
		const buildId = readFileSync(join(packageRoot, 'dist', 'build-id.txt'), 'utf8').trim();
		if (buildId) return `${version}+${buildId}`;
	} catch {}
	return version;
}

export interface ModuleCacheInput {
	compilerVersion: string;
	target: 'ios' | 'android';
	optionsFingerprint: string;
	sourcePath: string;
	sourceText: string;
	dependencies?: ReadonlyArray<{ path: string; text: string }>;
}

export interface TranslationCacheEntry {
	key: string;
	sourcePath: string;
	outputPath: string;
	codeHash: string;
	emittedLines?: number;
	/** Optional source-line table ranges ([generatedLine, sourceFile, sourceLine]) cached alongside formatted output. */
	lineRanges?: [number, string, number][];
	updatedAt: number;
}

interface CacheFileData {
	schema: number;
	compilerVersion: string;
	target: 'ios' | 'android';
	entries: Record<string, TranslationCacheEntry>;
}

export interface TranslationCacheStats {
	entries: number;
	hits: number;
	misses: number;
}

/** Deterministic SHA-256 hex digest of UTF-8 text. */
export function hashText(text: string): string {
	return createHash('sha256').update(text, 'utf8').digest('hex');
}

/**
 * Computes a deterministic cache key for a translated module.
 * Any change to compiler version, target platform, build options, module source,
 * or any dependency path/content changes the resulting key.
 */
export function computeModuleCacheKey(input: ModuleCacheInput): string {
	const h = createHash('sha256');
	h.update(`schema:${TRANSLATION_CACHE_SCHEMA}\0`);
	h.update(`version:${input.compilerVersion}\0`);
	h.update(`target:${input.target}\0`);
	h.update(`options:${input.optionsFingerprint}\0`);
	h.update(`source:${input.sourcePath}\0`);
	h.update(`content:${hashText(input.sourceText)}\0`);
	if (input.dependencies?.length) {
		const sorted = [...input.dependencies].sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0));
		for (const dep of sorted) {
			h.update(`dep:${dep.path}=${hashText(dep.text)}\0`);
		}
	}
	return h.digest('hex');
}

export class TranslationCache {
	private readonly file: string;
	private readonly compilerVersion: string;
	private readonly target: 'ios' | 'android';
	private readonly entries: Map<string, TranslationCacheEntry>;
	private hits = 0;
	private misses = 0;
	private dirty = false;

	private constructor(file: string, compilerVersion: string, target: 'ios' | 'android', entries: Map<string, TranslationCacheEntry>) {
		this.file = file;
		this.compilerVersion = compilerVersion;
		this.target = target;
		this.entries = entries;
	}

	/**
	 * Loads a translation cache from disk. Missing, corrupt, schema-mismatched,
	 * version-mismatched, or target-mismatched files cleanly yield an empty cache.
	 */
	static load(file: string, compilerVersion: string, target: 'ios' | 'android'): TranslationCache {
		const entries = new Map<string, TranslationCacheEntry>();
		if (existsSync(file)) {
			try {
				const raw = JSON.parse(readFileSync(file, 'utf8')) as Partial<CacheFileData>;
				if (raw && raw.schema === TRANSLATION_CACHE_SCHEMA && raw.compilerVersion === compilerVersion && raw.target === target && raw.entries && typeof raw.entries === 'object') {
					for (const [sourcePath, entry] of Object.entries(raw.entries)) {
						if (entry && typeof entry.key === 'string' && typeof entry.outputPath === 'string' && typeof entry.codeHash === 'string') {
							entries.set(sourcePath, {
								key: entry.key,
								sourcePath,
								outputPath: entry.outputPath,
								codeHash: entry.codeHash,
								emittedLines: typeof entry.emittedLines === 'number' ? entry.emittedLines : undefined,
								lineRanges: Array.isArray(entry.lineRanges) ? entry.lineRanges : undefined,
								updatedAt: typeof entry.updatedAt === 'number' ? entry.updatedAt : 0,
							});
						}
					}
				}
			} catch {
				// Corrupt or unreadable cache file: start fresh without failing the build.
			}
		}
		return new TranslationCache(file, compilerVersion, target, entries);
	}

	/**
	 * Returns the cached entry only when the key matches and (if `verifyOutput` is true)
	 * the on-disk output file still exists with the exact recorded `codeHash`.
	 */
	lookup(sourcePath: string, key: string, options?: { expectedOutputPath?: string; verifyOutput?: boolean }): TranslationCacheEntry | null {
		const entry = this.entries.get(sourcePath);
		if (!entry || entry.key !== key) {
			this.misses++;
			return null;
		}
		if (options?.expectedOutputPath && entry.outputPath !== options.expectedOutputPath) {
			this.misses++;
			return null;
		}
		if (options?.verifyOutput !== false) {
			if (!existsSync(entry.outputPath)) {
				this.misses++;
				return null;
			}
			try {
				if (hashText(readFileSync(entry.outputPath, 'utf8')) !== entry.codeHash) {
					this.misses++;
					return null;
				}
			} catch {
				this.misses++;
				return null;
			}
		}
		this.hits++;
		return entry;
	}

	/** Records a freshly emitted module in the cache. */
	record(entry: Omit<TranslationCacheEntry, 'updatedAt'>): void {
		this.entries.set(entry.sourcePath, { ...entry, updatedAt: Date.now() });
		this.dirty = true;
	}

	/** Removes entries whose source files are no longer part of the build. */
	prune(activeSourcePaths: ReadonlySet<string>): number {
		let removed = 0;
		for (const sourcePath of [...this.entries.keys()]) {
			if (!activeSourcePaths.has(sourcePath)) {
				this.entries.delete(sourcePath);
				removed++;
				this.dirty = true;
			}
		}
		return removed;
	}

	stats(): TranslationCacheStats {
		return { entries: this.entries.size, hits: this.hits, misses: this.misses };
	}

	/** Persists the cache to disk only when its serialized content changed. */
	save(): boolean {
		if (!this.dirty && existsSync(this.file)) return false;
		mkdirSync(dirname(this.file), { recursive: true });
		const ordered: Record<string, TranslationCacheEntry> = {};
		for (const key of [...this.entries.keys()].sort()) {
			ordered[key] = this.entries.get(key)!;
		}
		const payload: CacheFileData = {
			schema: TRANSLATION_CACHE_SCHEMA,
			compilerVersion: this.compilerVersion,
			target: this.target,
			entries: ordered,
		};
		const next = JSON.stringify(payload, null, 2) + '\n';
		const prev = existsSync(this.file) ? readFileSync(this.file, 'utf8') : null;
		writeIfChanged(this.file, next);
		this.dirty = false;
		return prev !== next;
	}
}
