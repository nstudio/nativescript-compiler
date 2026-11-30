// A plugin's TypeScript type named like a class of the native module it wraps (ncharts' `LineChartData` interface beside
// DGCharts' `LineChartData` class): app code typed by it gets the plugin's type, read from its published declarations.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import ts from 'typescript';
import { Translator } from '../../src/swift/translator.ts';
import { registerDeclarationModule, tables } from '../../src/swift/native/sdk-tables.ts';
import type { NativeClass, NativeTable } from '../../src/swift/native/sdk-types.ts';
import { collectProperties } from '../../src/program/properties.ts';

const MOD = '__TestNamedCharts';

const cls = (swift: string, base?: string): NativeClass => ({ swift, kind: 'class', module: MOD, ...(base ? { base } : {}), instance: {}, static: {}, constructors: {}, inits: {} });

const table = (): NativeTable => ({
	module: MOD,
	sdk: 'test',
	classes: { NSObject: cls('NSObject'), ChartData: cls('ChartData', 'NSObject'), LineChartData: cls('LineChartData', 'ChartData'), NativeOnly: cls('NativeOnly', 'NSObject') },
	enums: {},
	functions: {},
	constants: {},
	structs: {},
});

const NATIVE_DTS = `
	declare class NSObject { static alloc(): NSObject; init(): this; }
	declare class ChartData extends NSObject { }
	declare class LineChartData extends ChartData { }
`;

const PLUGIN_TYPES = `
	export interface LineDataSet { label: string; values: number[]; }
	export interface LineChartData { dataSets: LineDataSet[]; }
`;

/** A plugin's own declaration of a native class newer than its typings, global in a declaration file of its package. */
const PLUGIN_GLOBALS = `declare class NativeOnly extends NSObject { }`;

function appSwift(code: string, root = '/node_modules/charts-plugin'): string {
	tables.set(MOD, table());
	try {
		const files = new Map([
			[`${root}/types/objc!${MOD}.d.ts`, NATIVE_DTS],
			[`${root}/types.d.ts`, PLUGIN_TYPES],
			[`${root}/globals.d.ts`, PLUGIN_GLOBALS],
			['/app/chart.ts', code],
		]);
		const fileName = '/app/chart.ts';
		const options: ts.CompilerOptions = { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ESNext, moduleResolution: ts.ModuleResolutionKind.Bundler, strict: true };
		const host = ts.createCompilerHost(options);
		const getSourceFile = host.getSourceFile.bind(host);
		const fileExists = host.fileExists.bind(host);
		const readFile = host.readFile.bind(host);
		host.getSourceFile = (name, lang) => (files.has(name) ? ts.createSourceFile(name, files.get(name)!, lang, true) : getSourceFile(name, lang));
		host.fileExists = (name) => files.has(name) || fileExists(name);
		host.readFile = (name) => files.get(name) ?? readFile(name);
		host.resolveModuleNameLiterals = (lits) => lits.map((l) => (l.text === 'charts-plugin/types' ? { resolvedModule: { resolvedFileName: `${root}/types.d.ts`, extension: ts.Extension.Dts, isExternalLibraryImport: true } } : { resolvedModule: undefined }));
		const program = ts.createProgram([...files.keys()], options, host);
		const sf = program.getSourceFile(fileName)!;
		const checker = program.getTypeChecker();
		const translator = new Translator(checker, new Map(), [sf], { lenient: false, pluginModules: [MOD], nativeModules: [MOD], properties: collectProperties(checker, [sf]) });
		return translator.module(sf).code;
	} finally {
		tables.delete(MOD);
	}
}

const SERIES = `
	import type { LineChartData } from 'charts-plugin/types';
	export function series(label: string): LineChartData {
		return { dataSets: [{ label, values: [1, 2, 3] }] };
	}
	export const chart: LineChartData = series('a');
	export const count = chart.dataSets.length;
`;

const MAKE = `
	export function make(): NativeOnly {
		return NativeOnly.alloc().init() as NativeOnly;
	}
`;

const assertPluginTyped = (swift: string) => {
	assert.doesNotMatch(swift, /LineChartData\(/);
	assert.doesNotMatch(swift, /[:>]\s*LineChartData\b/);
	assert.doesNotMatch(swift, /import __TestNamedCharts/);
};

const darwinOnly = { skip: process.platform !== 'darwin' && 'the SDK lookup of an ambient declaration runs on macOS' };

test("app code typed by a plugin's interface named like a native class is typed by the interface, not the class", darwinOnly, () => {
	assertPluginTyped(appSwift(SERIES));
});

test("a plugin's global declaration of a class of its native module is that class, as is a module's own ambient one", darwinOnly, () => {
	assert.match(appSwift(MAKE), /-> NativeOnly\b/);
	const local = appSwift(`
		import type { LineChartData } from 'charts-plugin/types';
		declare class NativeOnly extends NSObject { }
		export function make(data: LineChartData): NativeOnly {
			return NativeOnly.alloc().init() as NativeOnly;
		}
	`);
	assert.match(local, /-> NativeOnly\b/);
});

// The plugin's package declares a Swift package: its declaration files are matched to that package's module by the names they declare.
test('the same where those declaration files are registered as typings of the native module', () => {
	const root = '/node_modules/registered-charts-plugin';
	for (const f of ['types.d.ts', 'globals.d.ts']) registerDeclarationModule(`${root}/${f}`, MOD);
	assertPluginTyped(appSwift(SERIES, root));
	assert.match(appSwift(MAKE, root), /-> NativeOnly\b/);
});
