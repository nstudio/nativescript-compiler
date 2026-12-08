import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { computeModuleCacheKey, hashText, TranslationCache } from '../../src/driver/translation-cache.ts';

test('computeModuleCacheKey is deterministic regardless of dependency order and invalidates on any input change', () => {
	const base = {
		compilerVersion: '1.0.0-alpha.40',
		target: 'android' as const,
		optionsFingerprint: 'strict=true,sourceLines=true',
		sourcePath: '/app/src/home.ts',
		sourceText: 'export const x = 1;',
		dependencies: [
			{ path: '/app/src/b.ts', text: 'export const b = 2;' },
			{ path: '/app/src/a.ts', text: 'export const a = 1;' },
		],
	};
	const reordered = { ...base, dependencies: [...base.dependencies].reverse() };
	assert.equal(computeModuleCacheKey(base), computeModuleCacheKey(reordered));

	assert.notEqual(computeModuleCacheKey(base), computeModuleCacheKey({ ...base, compilerVersion: '1.0.0-alpha.41' }));
	assert.notEqual(computeModuleCacheKey(base), computeModuleCacheKey({ ...base, target: 'ios' }));
	assert.notEqual(computeModuleCacheKey(base), computeModuleCacheKey({ ...base, optionsFingerprint: 'strict=false' }));
	assert.notEqual(computeModuleCacheKey(base), computeModuleCacheKey({ ...base, sourceText: 'export const x = 2;' }));
	assert.notEqual(
		computeModuleCacheKey(base),
		computeModuleCacheKey({
			...base,
			dependencies: [
				{ path: '/app/src/a.ts', text: 'export const a = 99;' },
				{ path: '/app/src/b.ts', text: 'export const b = 2;' },
			],
		}),
	);
});

test('TranslationCache persists entries, detects output tampering, prunes removed files, and resets on version/target change', () => {
	const dir = mkdtempSync(join(tmpdir(), 'ns-tcache-'));
	try {
		const cacheFile = join(dir, '.ns-translation-cache.json');
		const outFile = join(dir, 'Home.kt');
		const emitted = 'package app\nobject Home { val x = 1.0 }\n';
		writeFileSync(outFile, emitted);

		const key = computeModuleCacheKey({
			compilerVersion: '1.0.0-alpha.40',
			target: 'android',
			optionsFingerprint: 'default',
			sourcePath: '/app/home.ts',
			sourceText: 'export const x = 1;',
		});

		const cache1 = TranslationCache.load(cacheFile, '1.0.0-alpha.40', 'android');
		assert.equal(cache1.lookup('/app/home.ts', key), null);
		cache1.record({ sourcePath: '/app/home.ts', outputPath: outFile, key, codeHash: hashText(emitted), emittedLines: 2 });
		cache1.record({ sourcePath: '/app/stale.ts', outputPath: join(dir, 'Stale.kt'), key: 'old', codeHash: 'deadbeef' });
		assert.equal(cache1.save(), true);
		assert.equal(cache1.save(), false);

		// Reload with matching version + target -> hit
		const cache2 = TranslationCache.load(cacheFile, '1.0.0-alpha.40', 'android');
		const hit = cache2.lookup('/app/home.ts', key, { expectedOutputPath: outFile });
		assert.ok(hit);
		assert.equal(hit.outputPath, outFile);
		assert.equal(cache2.stats().hits, 1);

		// Prune removed module
		assert.equal(cache2.prune(new Set(['/app/home.ts'])), 1);
		assert.equal(cache2.stats().entries, 1);

		// Tampering with generated output invalidates lookup
		writeFileSync(outFile, emitted + '// edited\n');
		assert.equal(cache2.lookup('/app/home.ts', key, { expectedOutputPath: outFile }), null);

		// Version or target change cleanly yields an empty cache
		const cacheNewVer = TranslationCache.load(cacheFile, '1.0.0-alpha.41', 'android');
		assert.equal(cacheNewVer.stats().entries, 0);
		const cacheOtherTarget = TranslationCache.load(cacheFile, '1.0.0-alpha.40', 'ios');
		assert.equal(cacheOtherTarget.stats().entries, 0);

		// Corrupt JSON recovers gracefully
		writeFileSync(cacheFile, '{not valid json');
		const cacheCorrupt = TranslationCache.load(cacheFile, '1.0.0-alpha.40', 'android');
		assert.equal(cacheCorrupt.stats().entries, 0);
	} finally {
		rmSync(dir, { recursive: true, force: true });
	}
});
