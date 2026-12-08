#!/usr/bin/env node
// Real-World Ecosystem Library Corpus harness: compiles realistic third-party JS/TS
// library idioms (reactive streams, schema validation, immutable stores, typed event
// buses with binary frames, recursive AST parsers, Date/Intl/URL utilities) to Swift
// and Kotlin and verifies exact stdout/exit parity against Node.
//   node packages/compiler/tests/corpus/run.ts [--swift | --kotlin | --both] [filter...]
import { spawnSync } from 'node:child_process';
import { mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, delimiter, join, resolve } from 'node:path';
import { buildKotlinRuntime, buildSwiftRuntime, kotlinMain, kotlinStdlib, kotlinc, swiftMain, swiftc, translateKotlin, translateSwift, ts } from '../native-build.ts';

const CASES_DIR = resolve(import.meta.dirname, 'cases');

const argv = process.argv.slice(2);
const wantSwift = argv.includes('--swift') || argv.includes('--both') || !argv.includes('--kotlin');
const wantKotlin = argv.includes('--kotlin') || argv.includes('--both') || !argv.includes('--swift');
const filters = argv.filter((a) => !a.startsWith('--'));

const cases = readdirSync(CASES_DIR)
	.filter((f) => f.endsWith('.ts'))
	.sort()
	.filter((f) => !filters.length || filters.some((q) => f.includes(q)));

if (!cases.length) {
	console.error('No corpus cases matched filters:', filters.join(', '));
	process.exit(2);
}

const work = join(tmpdir(), `ns-corpus-${Date.now()}`);
mkdirSync(work, { recursive: true });

function runNode(file: string): { status: number; out: string } {
	const js = ts.transpileModule(readFileSync(file, 'utf8'), { compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ESNext } }).outputText;
	const tmpFile = join(work, `${basename(file, '.ts')}.mjs`);
	writeFileSync(tmpFile, js);
	const r = spawnSync(process.execPath, [tmpFile], { encoding: 'utf8', timeout: 15_000 });
	return { status: r.status ?? 1, out: `${r.stdout ?? ''}${r.stderr ?? ''}`.trim() };
}

let passed = 0;
let failed = 0;

try {
	const nodeResults = new Map<string, { status: number; out: string }>();
	for (const file of cases) {
		const full = join(CASES_DIR, file);
		const nr = runNode(full);
		if (nr.status !== 0 || !nr.out) {
			console.error(`✗ ${file} (node): failed with exit ${nr.status}\n${nr.out}`);
			process.exit(1);
		}
		nodeResults.set(file, nr);
	}

	const targets: ('swift' | 'kotlin')[] = [...(wantSwift ? (['swift'] as const) : []), ...(wantKotlin ? (['kotlin'] as const) : [])];
	for (const target of targets) {
		const targetDir = join(work, target);
		const rtDir = join(targetDir, '_runtime');
		mkdirSync(rtDir, { recursive: true });
		let ktJar = '';
		if (target === 'swift') buildSwiftRuntime(rtDir, '-Onone');
		else ktJar = buildKotlinRuntime(rtDir);

		for (const file of cases) {
			const name = basename(file, '.ts');
			const full = join(CASES_DIR, file);
			const dir = join(targetDir, name);
			const expected = nodeResults.get(file)!;
			try {
				if (target === 'swift') {
					const mods = translateSwift([full], dir, {});
					writeFileSync(join(dir, 'main.swift'), swiftMain(mods));
					const sources = readdirSync(dir)
						.filter((f) => f.endsWith('.swift'))
						.map((f) => join(dir, f));
					const exe = join(dir, name);
					const errs = swiftc(sources, exe, rtDir, '-Onone');
					if (errs) {
						console.error(`✗ ${name} (swift): swiftc failed:\n${errs.join('\n')}`);
						failed++;
						continue;
					}
					const run = spawnSync(exe, [], { encoding: 'utf8', timeout: 15_000 });
					const actualOut = `${run.stdout ?? ''}${run.stderr ?? ''}`.trim();
					if ((run.status ?? 1) !== expected.status || actualOut !== expected.out) {
						console.error(`✗ ${name} (swift): output mismatch\n  node:   ${JSON.stringify(expected.out)}\n  native: ${JSON.stringify(actualOut)}`);
						failed++;
					} else {
						console.log(`✓ ${name} (swift)`);
						passed++;
					}
				} else {
					const pkg = 'corpus_' + name.replace(/\W/g, '_');
					const mods = translateKotlin([full], dir, pkg, {});
					writeFileSync(join(dir, 'Main.kt'), kotlinMain(mods, pkg));
					const sources = readdirSync(dir)
						.filter((f) => f.endsWith('.kt'))
						.map((f) => join(dir, f));
					const jar = join(dir, `${name}.jar`);
					const errs = kotlinc(sources, jar, [ktJar]);
					if (errs) {
						console.error(`✗ ${name} (kotlin): kotlinc failed:\n${errs.join('\n')}`);
						failed++;
						continue;
					}
					const cp = [jar, ktJar, kotlinStdlib()].join(delimiter);
					const run = spawnSync('java', ['-cp', cp, `${pkg}.entry.MainKt`], { encoding: 'utf8', timeout: 15_000 });
					const actualOut = `${run.stdout ?? ''}${run.stderr ?? ''}`.trim();
					if ((run.status ?? 1) !== expected.status || actualOut !== expected.out) {
						console.error(`✗ ${name} (kotlin): output mismatch\n  node:   ${JSON.stringify(expected.out)}\n  native: ${JSON.stringify(actualOut)}`);
						failed++;
					} else {
						console.log(`✓ ${name} (kotlin)`);
						passed++;
					}
				}
			} catch (err) {
				console.error(`✗ ${name} (${target}): ${(err as Error).message}`);
				failed++;
			}
		}
	}
	console.log(`corpus: ${passed} passed, ${failed} failed (${cases.length} cases × ${targets.join(', ')})`);
	process.exit(failed > 0 ? 1 : 0);
} finally {
	rmSync(work, { recursive: true, force: true });
}
