// Shared lazy dynamic-import splitting (program/module-order.ts, swift/calls.ts, kotlin/calls.ts):
// modules reached only through `await import(…)` run on first import instead of eagerly at launch.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import ts from 'typescript';
import { importedLazily } from '../../src/program/module-order.ts';
import { Translator as SwiftTranslator } from '../../src/swift/translator.ts';
import { Translator as KotlinTranslator } from '../../src/kotlin/translator.ts';

function makeProgram(sources: Record<string, string>) {
	const files = new Map<string, string>(Object.entries(sources));
	const options: ts.CompilerOptions = {
		target: ts.ScriptTarget.ES2022,
		module: ts.ModuleKind.ESNext,
		moduleResolution: ts.ModuleResolutionKind.Bundler,
		strict: true,
		noLib: true,
	};
	const host = ts.createCompilerHost(options);
	const origGetSourceFile = host.getSourceFile.bind(host);
	host.getSourceFile = (fileName, languageVersion) => {
		const text = files.get(fileName);
		if (text !== undefined) return ts.createSourceFile(fileName, text, languageVersion, true);
		return origGetSourceFile(fileName, languageVersion);
	};
	host.fileExists = (f) => files.has(f);
	host.readFile = (f) => files.get(f);
	host.directoryExists = () => true;
	const names = [...files.keys()];
	const resolved = (containing: string, spec: string): string | undefined => {
		if (!spec.startsWith('./')) return undefined;
		const dir = containing.slice(0, containing.lastIndexOf('/'));
		const candidate = `${dir}/${spec.slice(2)}.ts`;
		return files.has(candidate) ? candidate : undefined;
	};
	host.resolveModuleNames = (specs, containing) => specs.map((s) => {
		const f = resolved(containing, s);
		return f ? { resolvedFileName: f, extension: ts.Extension.Ts, isExternalLibraryImport: false } : undefined;
	});
	const program = ts.createProgram(names, options, host);
	return { program, checker: program.getTypeChecker(), resolved };
}

test('importedLazily isolates dynamically-imported subgraphs from eager startup modules', () => {
	const { program, resolved } = makeProgram({
		'/app/main.ts': `
			import { eager } from './eager';
			import { feature as __import0_feature } from './lazy-entry';
			export function load() { return Promise.resolve({ feature: __import0_feature }); }
			console.log(eager);
		`,
		'/app/eager.ts': `
			import { shared } from './shared';
			export const eager = shared + 1;
		`,
		'/app/shared.ts': `export const shared = 10;`,
		'/app/lazy-entry.ts': `
			import { shared } from './shared';
			import { lazyOnly } from './lazy-dep';
			export const feature = shared + lazyOnly;
		`,
		'/app/lazy-dep.ts': `export const lazyOnly = 20;`,
		'/app/__app_modules.ts': `
			import { feature } from './lazy-entry';
			declare function __nsRegisterAppModules(m: Record<string, unknown>): void;
			__nsRegisterAppModules({ 'lazy-entry.ts': { feature } });
		`,
	});
	const files = ['/app/main.ts', '/app/eager.ts', '/app/shared.ts', '/app/lazy-entry.ts', '/app/lazy-dep.ts', '/app/__app_modules.ts'];
	const lazy = importedLazily(program, files, resolved);
	assert.deepEqual([...lazy.keys()].sort(), ['/app/lazy-dep.ts', '/app/lazy-entry.ts']);
	assert.deepEqual([...(lazy.get('/app/lazy-entry.ts') ?? [])].sort(), ['/app/lazy-dep.ts', '/app/lazy-entry.ts']);
	assert.deepEqual([...(lazy.get('/app/lazy-dep.ts') ?? [])], ['/app/lazy-dep.ts']);
});

test('both Swift and Kotlin emit AppModules.runImport for dynamic imports and __nsRegisterAppModules', () => {
	const lib = `
		interface Promise<T> {}
		interface PromiseConstructor { resolve<T>(value: T): Promise<T>; }
		declare var Promise: PromiseConstructor;
		declare function __nsRegisterAppModules(m: Record<string, any>): void;
	`;
	const { program, checker } = makeProgram({
		'/lib.d.ts': lib,
		'/app/lazy.ts': `export const value = 42;`,
		'/app/entry.ts': `
			import { value as __import0_value } from './lazy';
			export function load() { return Promise.resolve({ value: __import0_value }); }
		`,
		'/app/__app_modules.ts': `
			import { value } from './lazy';
			__nsRegisterAppModules({ 'lazy.ts': { value } });
		`,
	});
	const sfs = program.getSourceFiles().filter((f) => !f.isDeclarationFile);
	const moduleKey = (file: string) => file.replace(/^\/app\//, '');

	const swift = new SwiftTranslator(checker, new Map(), sfs, { moduleKey });
	const swiftEntry = swift.module(program.getSourceFile('/app/entry.ts')!).code;
	const swiftReg = swift.module(program.getSourceFile('/app/__app_modules.ts')!).init.join('\n');
	assert.match(swiftEntry, /AppModules\.runImport\("lazy\.ts"\)/);
	assert.match(swiftReg, /AppModules\.register\(file: "lazy\.ts"\)\s*\{\s*AppModules\.runImport\("lazy\.ts"\);/);

	const kotlin = new KotlinTranslator(checker, new Map(), sfs, { moduleKey });
	const kotlinEntry = kotlin.module(program.getSourceFile('/app/entry.ts')!).code;
	const kotlinReg = kotlin.module(program.getSourceFile('/app/__app_modules.ts')!).init.join('\n');
	assert.match(kotlinEntry, /AppModules\.runImport\("lazy\.ts"\)/);
	assert.match(kotlinReg, /AppModules\.register\("lazy\.ts"\)\s*\{\s*AppModules\.runImport\("lazy\.ts"\);/);
});
