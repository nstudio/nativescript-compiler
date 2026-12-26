import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import ts from 'typescript';
import { Translator as KotlinTranslator } from '../../src/kotlin/translator.ts';
import { shardKotlinDecls } from '../../src/targets/android/build.ts';
import { simulatorBuildArgs } from '../../src/targets/ios/resources.ts';

function compileKotlin(files: Record<string, string>) {
	const paths = Object.keys(files);
	const options: ts.CompilerOptions = {
		target: ts.ScriptTarget.ES2022,
		module: ts.ModuleKind.ESNext,
		strict: true,
		noEmit: true,
	};
	const host = ts.createCompilerHost(options);
	const readLib = host.getSourceFile.bind(host);
	host.getSourceFile = (name, version) => (Object.hasOwn(files, name) ? ts.createSourceFile(name, files[name], version, true) : readLib(name, version));
	const program = ts.createProgram(paths, options, host);
	const sfs = paths.map((p) => program.getSourceFile(p)!);
	const tr = new KotlinTranslator(program.getTypeChecker(), new Map(), sfs);
	const mods = sfs.map((sf) => tr.module(sf));
	return { tr, mods, shapes: tr.shapesCode(), shapeDecls: tr.shapeDecls() };
}

test('P0a: Kotlin hoists and deduplicates constant jsOrder and shape key lists into internal vals', () => {
	const { mods, shapes } = compileKotlin({
		'/app/people.ts': `
			export interface Person {
				id: number;
				name: string;
				bio?: string;
				quote: string;
			}
			export const list: Person[] = [
				{ id: 1, name: 'Alan', quote: 'a', bio: 'b' },
				{ id: 2, name: 'Grace', quote: 'c', bio: 'd' },
				{ id: 3, name: 'Donald', quote: 'e', bio: 'f' },
			];
		`,
	});
	const code = mods[0].code;
	// All 3 object literals with out-of-order keys must share ONE hoisted __jsKeys_N constant instead of allocating listOf(...) per literal.
	const jsOrderRefs = [...code.matchAll(/jsOrder = (__jsKeys_\d+)/g)].map((m) => m[1]);
	assert.equal(jsOrderRefs.length, 3, `expected 3 hoisted jsOrder references:\n${code}`);
	assert.equal(new Set(jsOrderRefs).size, 1, `expected all 3 identical key orders to reuse one constant:\n${code}`);
	assert.doesNotMatch(code, /jsOrder = listOf\(/, `must not allocate per-literal listOf(...) for constant jsOrder:\n${code}`);
	// Shapes must also reference hoisted key lists instead of allocating arrayListOf(...) on every jsKeys read.
	assert.doesNotMatch(shapes, /arrayListOf\("id"/, `shape jsKeys must not allocate arrayListOf(...) on every read:\n${shapes}`);
	assert.match(shapes, /internal val __jsKeys_\d+: List<String> = listOf\("id", "name", "quote", "bio"\)/, `expected hoisted constant declaration in shapes:\n${shapes}`);
});

test('P0a: shardKotlinDecls splits large declaration lists into bounded shards without breaking declarations', () => {
	const decls = Array.from({ length: 10 }, (_, i) => `class Shape_${i} {\n${Array.from({ length: 50 }, (__, j) => `    val f${j} = ${j}`).join('\n')}\n}`);
	const shards = shardKotlinDecls(decls, 160);
	assert.ok(shards.length >= 3, `expected >= 3 shards, got ${shards.length}`);
	for (const s of shards) {
		assert.ok(s.split('\n').length <= 165, `shard exceeded budget: ${s.split('\n').length} lines`);
	}
	const combined = shards.join('\n');
	for (let i = 0; i < 10; i++) {
		assert.match(combined, new RegExp(`class Shape_${i} \\{`), `missing Shape_${i} after sharding`);
	}
});

test('P0b: simulatorBuildArgs defaults to host arch and respects xcconfig arch overrides', () => {
	const dir = mkdtempSync(join(tmpdir(), 'ns-sim-arch-'));
	try {
		// Default (no xcconfig): builds only host arch.
		assert.deepEqual(simulatorBuildArgs(dir, 'arm64'), ['ARCHS=arm64', 'ONLY_ACTIVE_ARCH=YES']);
		assert.deepEqual(simulatorBuildArgs(dir, 'x86_64'), ['ARCHS=x86_64', 'ONLY_ACTIVE_ARCH=YES']);

		// App excludes x86_64 on simulator: arm64 host still builds arm64 only; x86_64 host respects exclusion.
		writeFileSync(join(dir, 'build.xcconfig'), 'EXCLUDED_ARCHS[sdk=iphonesimulator*] = x86_64\n');
		assert.deepEqual(simulatorBuildArgs(dir, 'arm64'), ['ARCHS=arm64', 'ONLY_ACTIVE_ARCH=YES']);
		assert.deepEqual(simulatorBuildArgs(dir, 'x86_64'), []);

		// Merged Pods release xcconfig excludes arm64 (e.g. Google MLKit): arm64 host must not force ARCHS=arm64.
		writeFileSync(join(dir, 'build.release.xcconfig'), 'EXCLUDED_ARCHS[sdk=iphonesimulator*] = arm64\n');
		assert.deepEqual(simulatorBuildArgs(dir, 'arm64'), []);
		assert.deepEqual(simulatorBuildArgs(dir, 'x86_64'), ['ARCHS=x86_64', 'ONLY_ACTIVE_ARCH=YES']);

		// Explicit ARCHS override in xcconfig is respected.
		writeFileSync(join(dir, 'build.release.xcconfig'), 'ARCHS[sdk=iphonesimulator*] = arm64 x86_64\n');
		assert.deepEqual(simulatorBuildArgs(dir, 'arm64'), []);

		// Explicit ONLY_ACTIVE_ARCH = NO in xcconfig is respected.
		writeFileSync(join(dir, 'build.release.xcconfig'), 'ONLY_ACTIVE_ARCH = NO\n');
		assert.deepEqual(simulatorBuildArgs(dir, 'arm64'), []);

		// CocoaPods Target Support Files release xcconfig excluding hostArch (e.g. Google MLKit) disables forced hostArch.
		rmSync(join(dir, 'build.release.xcconfig'));
		rmSync(join(dir, 'build.xcconfig'));
		const podDir = join(dir, 'Pods', 'Target Support Files', 'Pods-nsmyfender');
		mkdirSync(podDir, { recursive: true });
		writeFileSync(join(podDir, 'Pods-nsmyfender.release.xcconfig'), 'EXCLUDED_ARCHS[sdk=iphonesimulator*] = arm64\n');
		assert.deepEqual(simulatorBuildArgs(dir, 'arm64'), []);
		assert.deepEqual(simulatorBuildArgs(dir, 'x86_64'), ['ARCHS=x86_64', 'ONLY_ACTIVE_ARCH=YES']);
	} finally {
		rmSync(dir, { recursive: true, force: true });
	}
});
