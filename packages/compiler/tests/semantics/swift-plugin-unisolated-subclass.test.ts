// A Swift plugin's classes no main actor isolates (an `NSObject` subclass with initializers of its own, as DGCharts'
// renderers are), subclassed by plugin code and set by name from untyped code.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import ts from 'typescript';
import { Translator } from '../../src/swift/translator.ts';
import { tables } from '../../src/swift/native/sdk-tables.ts';
import { nativeDispatch, typedReadonly } from '../../src/swift/native/dispatch.ts';
import type { NativeClass, NativeTable } from '../../src/swift/native/sdk-types.ts';
import { collectProperties } from '../../src/program/properties.ts';

const MOD = '__TestRenderers';

const cls = (swift: string, base: string | undefined, rest: Partial<NativeClass> = {}): NativeClass => ({ swift, kind: 'class', module: MOD, ...(base ? { base } : {}), instance: {}, static: {}, constructors: {}, inits: {}, ...rest });

function table(): NativeTable {
	return {
		module: MOD,
		sdk: 'test',
		classes: {
			NSObject: cls('NSObject', undefined),
			ChartDataRendererBase: cls('DataRendererBase', 'NSObject'),
			BarChartRenderer: cls('BarChartRenderer', 'ChartDataRendererBase', {
				instance: { dataProvider: { kind: 'property', swift: 'dataProvider', type: '(any BarChartDataProvider)?', readonly: false } },
				inits: { initWithDataProviderAnimator: { kind: 'init', swift: 'init', labels: ['dataProvider', 'animator'], params: ['any BarChartDataProvider', 'Animator'], returns: 'BarChartRenderer', selector: 'initWithDataProvider:animator:' } },
			}),
			ChartViewBase: cls('ChartViewBase', 'NSObject', {
				instance: {
					xAxis: { kind: 'property', swift: 'xAxis', type: 'XAxis', readonly: false },
					valueFormatter: { kind: 'property', swift: 'valueFormatter', type: 'any ValueFormatter', readonly: false },
				},
			}),
		},
		enums: {},
		functions: {},
		constants: {},
		structs: {},
	};
}

const DTS = `
	declare class NSObject { static alloc(): NSObject; static new(): NSObject; init(): this; }
	interface BarChartDataProvider { }
	declare class ChartDataRendererBase extends NSObject { }
	declare class BarChartRenderer extends ChartDataRendererBase { dataProvider: BarChartDataProvider; initWithDataProviderAnimator(dataProvider: BarChartDataProvider, animator: any): this; }
	declare class ChartViewBase extends NSObject { readonly xAxis: any; valueFormatter: any; }
`;

function pluginSwift(code: string): string {
	tables.set(MOD, table());
	try {
		const dtsFile = `/objc!${MOD}.d.ts`;
		const fileName = '/plugin-case.ts';
		const options: ts.CompilerOptions = { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ESNext, strict: true, experimentalDecorators: true };
		const host = ts.createCompilerHost(options);
		const getSourceFile = host.getSourceFile.bind(host);
		const fileExists = host.fileExists.bind(host);
		const readFile = host.readFile.bind(host);
		host.getSourceFile = (name, lang) => (name === dtsFile ? ts.createSourceFile(name, DTS, lang, true) : name === fileName ? ts.createSourceFile(name, code, lang, true) : getSourceFile(name, lang));
		host.fileExists = (name) => name === dtsFile || name === fileName || fileExists(name);
		host.readFile = (name) => (name === dtsFile ? DTS : name === fileName ? code : readFile(name));
		const program = ts.createProgram([dtsFile, fileName], options, host);
		const sf = program.getSourceFile(fileName)!;
		const checker = program.getTypeChecker();
		const translator = new Translator(checker, new Map(), [sf], { lenient: true, pluginFiles: [fileName], pluginModules: [MOD], nativeModules: [MOD], properties: collectProperties(checker, [sf]) });
		return translator.module(sf).code;
	} finally {
		tables.delete(MOD);
	}
}

const RENDERER = `
	declare function NativeClass(): ClassDecorator;
	@NativeClass()
	export class ValuesRenderer extends BarChartRenderer {
		public dataProvider: any;
		private _configs: any[] = [];
		static make(chart: any): ValuesRenderer {
			const r = ValuesRenderer.alloc().initWithDataProviderAnimator(chart, chart.animator) as ValuesRenderer;
			r._configs = [];
			return r;
		}
		count(): number {
			return this._configs.length + (this.dataProvider ? 1 : 0);
		}
	}
`;

test("a subclass of a plugin's unisolated class overrides its designated initializers nonisolated, and is Sendable to the main thread", () => {
	const swift = pluginSwift(RENDERER);
	assert.match(swift, /final class ValuesRenderer: BarChartRenderer, @unchecked Sendable\b/);
	assert.match(swift, /nonisolated override init\(dataProvider __p0: any BarChartDataProvider, animator __p1: Animator\) \{\n\s+super\.init\(dataProvider: __p0, animator: __p1\)\n\s+\}/);
});

test("a field redeclaring the type of its native base's property is that property, not a field of its own", () => {
	const swift = pluginSwift(RENDERER);
	assert.doesNotMatch(swift, /var dataProvider\b/);
	assert.match(swift, /var _configs\b/);
});

test("untyped code setting a plugin's property by name: an existential's metatype, and none its typings declare readonly", () => {
	tables.set(MOD, table());
	try {
		const uses = new Map([
			['xAxis', { get: false, set: true, arities: new Set<number>() }],
			['valueFormatter', { get: false, set: true, arities: new Set<number>() }],
		]);
		const dts = ts.createSourceFile(`/objc!${MOD}.d.ts`, DTS, ts.ScriptTarget.ES2022, true);
		const swift = nativeDispatch([MOD], uses, '17.0', {}, () => false, typedReadonly([dts], [MOD]))!;
		assert.match(swift, /o\.valueFormatter = jsNativeArgument\(value, \(any ValueFormatter\)\.self\)/);
		assert.doesNotMatch(swift, /o\.xAxis = /);
	} finally {
		tables.delete(MOD);
	}
});
