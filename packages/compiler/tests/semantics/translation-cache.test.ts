import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import ts from 'typescript';
import { computeModuleCacheKey, hashText, readCompilerFingerprint, readCompilerVersion, TranslationCache } from '../../src/driver/translation-cache.ts';
import { SourceLines } from '../../src/program/source-lines.ts';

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

test('TranslationCache persists source-line ranges and readCompilerVersion reads package version', () => {
	const dir = mkdtempSync(join(tmpdir(), 'ns-tcache-lines-'));
	try {
		const cacheFile = join(dir, '.ns-translation-cache.json');
		const outFile = join(dir, 'App.kt');
		const emitted = 'package app\nfun main() {}\n';
		writeFileSync(outFile, emitted);
		const ranges: [number, string, number][] = [
			[1, 'app.ts', 1],
			[2, 'app.ts', 5],
		];

		const cache1 = TranslationCache.load(cacheFile, '9.2.0-alpha.42', 'android');
		cache1.record({ sourcePath: 'App.kt', outputPath: outFile, key: 'k1', codeHash: hashText(emitted), emittedLines: 2, lineRanges: ranges });
		assert.equal(cache1.save(), true);

		const cache2 = TranslationCache.load(cacheFile, '9.2.0-alpha.42', 'android');
		const hit = cache2.lookup('App.kt', 'k1', { expectedOutputPath: outFile });
		assert.ok(hit);
		assert.deepEqual(hit.lineRanges, ranges);

		const compilerRoot = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
		const ver = readCompilerVersion(compilerRoot);
		assert.match(ver, /^\d+\.\d+\.\d+/);
		assert.equal(readCompilerVersion(join(dir, 'missing')), 'dev');

		// Content-aware fingerprint invalidates cache when dist/build-id.txt changes at the same package version.
		const fakePkg = join(dir, 'fake-compiler');
		mkdirSync(join(fakePkg, 'dist'), { recursive: true });
		writeFileSync(join(fakePkg, 'package.json'), JSON.stringify({ version: '9.2.0-alpha.13' }));
		writeFileSync(join(fakePkg, 'dist', 'build-id.txt'), 'aaaa1111\n');
		const fp1 = readCompilerFingerprint(fakePkg);
		assert.equal(fp1, '9.2.0-alpha.13+aaaa1111');
		const c1 = TranslationCache.load(join(dir, 'fp-cache.json'), fp1, 'ios');
		c1.record({ sourcePath: 'a.ts', outputPath: outFile, key: 'k1', codeHash: hashText(emitted) });
		c1.save();
		writeFileSync(join(fakePkg, 'dist', 'build-id.txt'), 'bbbb2222\n');
		const fp2 = readCompilerFingerprint(fakePkg);
		assert.equal(fp2, '9.2.0-alpha.13+bbbb2222');
		const c2 = TranslationCache.load(join(dir, 'fp-cache.json'), fp2, 'ios');
		assert.equal(c2.lookup('a.ts', 'k1', { expectedOutputPath: outFile }), null);
	} finally {
		rmSync(dir, { recursive: true, force: true });
	}
});

test('SourceLines.stableText is invariant to global marker index shifts across builds', () => {
	const sfA = ts.createSourceFile('/app/a.ts', 'export const a = 1;\nexport const a2 = 2;\n', ts.ScriptTarget.ES2022, true);
	const sfB = ts.createSourceFile('/app/b.ts', 'export const b = 1;\n', ts.ScriptTarget.ES2022, true);
	const sfBShifted = ts.createSourceFile('/app/b.ts', '\nexport const b = 1;\n', ts.ScriptTarget.ES2022, true);

	// Build 1: mark B first (marker index 0)
	const sl1 = new SourceLines(new Map());
	const code1 = `${sl1.mark(sfB.statements[0])}val b = 1.0\n`;

	// Build 2: mark A statements first (indices 0, 1), then B (index 2)
	const sl2 = new SourceLines(new Map());
	sl2.mark(sfA.statements[0]);
	sl2.mark(sfA.statements[1]);
	const code2 = `${sl2.mark(sfB.statements[0])}val b = 1.0\n`;

	assert.notEqual(code1, code2);
	assert.equal(sl1.stableText(code1), sl2.stableText(code2));

	// Build 3: B's statement shifts down a line -> stableText MUST change
	const sl3 = new SourceLines(new Map());
	const code3 = `${sl3.mark(sfBShifted.statements[0])}val b = 1.0\n`;
	assert.notEqual(sl1.stableText(code1), sl3.stableText(code3));
});
