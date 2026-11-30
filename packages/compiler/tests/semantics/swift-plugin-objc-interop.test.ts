// A Swift plugin framework's Objective-C surface, as its symbol graph gives it and app code reaches it: nested `@objc`
// enums, convenience initializers a subclass inherits, and selector-named exposed methods of a native subclass.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import ts from 'typescript';
import { Translator } from '../../src/swift/translator.ts';
import { tableOfGraphs, tables, type SymbolGraph } from '../../src/swift/native/sdk-tables.ts';
import { lookupInit } from '../../src/swift/native/sdk.ts';
import type { NativeTable } from '../../src/swift/native/sdk-types.ts';
import { collectProperties } from '../../src/program/properties.ts';

const MOD = '__TestCharts';

type Frag = [kind: string, spelling: string];
const sym = (usr: string, kind: string, path: string[], decl: Frag[], params: Frag[][] = []) => ({
	identifier: { precise: usr },
	kind: { identifier: kind },
	pathComponents: path,
	accessLevel: 'public',
	declarationFragments: decl.map(([k, spelling]) => ({ kind: k, spelling })),
	...(kind === 'swift.init' ? { functionSignature: { parameters: params.map((d) => ({ declarationFragments: d.map(([k, spelling]) => ({ kind: k, spelling })) })) } } : {}),
});
const memberOf = (source: string, target: string) => ({ kind: 'memberOf', source, target });
const init = (owner: string, usr: string, keywords: string[], label?: string, type = 'Any'): ReturnType<typeof sym> =>
	sym(usr, 'swift.init', [owner, label ? `init(${label}:)` : 'init()'], [...keywords.flatMap((k): Frag[] => [k.startsWith('@') ? ['attribute', k] : ['keyword', k], ['text', ' ']]), ['keyword', 'init'], ['text', label ? '(' : '()'], ...(label ? ([['externalParam', label], ['text', `: ${type})`]] as Frag[]) : [])], label ? [[['identifier', label], ['text', `: ${type}`]]] : []);

/** What DGCharts' symbol graph has of these declarations, the USRs as swift-symbolgraph-extract writes them. */
function chartsGraph(): SymbolGraph {
	const m = `c:@M@${MOD}`;
	const yAxis = `${m}@objc(cs)ChartYAxis`;
	const dep = 's:8DGCharts5YAxisC14AxisDependencyO';
	const pos = 's:8DGCharts5YAxisC13LabelPositionO';
	const data = `${m}@objc(cs)ChartData`;
	const pie = `${m}@objc(cs)PieChartData`;
	const bar = `${m}@objc(cs)BarChartData`;
	const symbols = [
		sym(yAxis, 'swift.class', ['YAxis'], [['attribute', '@objc'], ['text', '(ChartYAxis) '], ['keyword', 'class'], ['text', ' '], ['identifier', 'YAxis']]),
		// `@objc public enum AxisDependency: Int { case left, right }` inside YAxis.
		sym(dep, 'swift.enum', ['YAxis', 'AxisDependency'], [['attribute', '@objc'], ['text', ' '], ['keyword', 'enum'], ['text', ' '], ['identifier', 'AxisDependency']]),
		sym(`${dep}4leftyA2EmF`, 'swift.enum.case', ['YAxis', 'AxisDependency', 'left'], [['keyword', 'case'], ['text', ' '], ['identifier', 'left']]),
		sym(`${dep}5rightyA2EmF`, 'swift.enum.case', ['YAxis', 'AxisDependency', 'right'], [['keyword', 'case'], ['text', ' '], ['identifier', 'right']]),
		init('YAxis.AxisDependency', `${dep}8rawValueAESgSi_tcfc`, [], 'rawValue', 'Int'),
		// The C enum the module's generated header declares of it, which a framework's module map shows Swift too.
		sym(`${m}@E@AxisDependency`, 'swift.enum', ['AxisDependency'], [['keyword', 'enum'], ['text', ' '], ['identifier', 'AxisDependency']]),
		sym(`${m}@E@AxisDependency@AxisDependencyLeft`, 'swift.enum.case', ['AxisDependency', 'left'], [['keyword', 'case'], ['text', ' '], ['identifier', 'left']]),
		sym(`${m}@E@AxisDependency@AxisDependencyRight`, 'swift.enum.case', ['AxisDependency', 'right'], [['keyword', 'case'], ['text', ' '], ['identifier', 'right']]),
		// `@objc(YAxisLabelPosition) public enum LabelPosition: Int { case outsideChart, insideChart }` inside YAxis.
		sym(pos, 'swift.enum', ['YAxis', 'LabelPosition'], [['attribute', '@objc'], ['text', '(YAxisLabelPosition) '], ['keyword', 'enum'], ['text', ' '], ['identifier', 'LabelPosition']]),
		sym(`${pos}12outsideChartyA2EmF`, 'swift.enum.case', ['YAxis', 'LabelPosition', 'outsideChart'], [['keyword', 'case'], ['text', ' '], ['identifier', 'outsideChart']]),
		sym(`${pos}11insideChartyA2EmF`, 'swift.enum.case', ['YAxis', 'LabelPosition', 'insideChart'], [['keyword', 'case'], ['text', ' '], ['identifier', 'insideChart']]),
		init('YAxis.LabelPosition', `${pos}8rawValueAESgSi_tcfc`, [], 'rawValue', 'Int'),
		// ChartData: designated init() and init(dataSets:), convenience init(dataSet:).
		sym(data, 'swift.class', ['ChartData'], [['keyword', 'class'], ['text', ' '], ['identifier', 'ChartData']]),
		init('ChartData', `${data}(im)init`, ['override', 'required']),
		init('ChartData', `${data}(im)initWithDataSets:`, ['@objc'], 'dataSets', '[Any]'),
		init('ChartData', `${data}(im)initWithDataSet:`, ['@objc', 'convenience'], 'dataSet'),
		// PieChartData overrides both designated initializers; BarChartData only one of them.
		sym(pie, 'swift.class', ['PieChartData'], [['keyword', 'class'], ['text', ' '], ['identifier', 'PieChartData']]),
		init('PieChartData', `${pie}(im)init`, ['required']),
		init('PieChartData', `${pie}(im)initWithDataSets:`, ['override'], 'dataSets', '[Any]'),
		sym(bar, 'swift.class', ['BarChartData'], [['keyword', 'class'], ['text', ' '], ['identifier', 'BarChartData']]),
		init('BarChartData', `${bar}(im)init`, ['required']),
	];
	const relationships = [
		memberOf(dep, yAxis),
		memberOf(`${dep}4leftyA2EmF`, dep),
		memberOf(`${dep}5rightyA2EmF`, dep),
		memberOf(`${dep}8rawValueAESgSi_tcfc`, dep),
		memberOf(`${m}@E@AxisDependency@AxisDependencyLeft`, `${m}@E@AxisDependency`),
		memberOf(`${m}@E@AxisDependency@AxisDependencyRight`, `${m}@E@AxisDependency`),
		memberOf(pos, yAxis),
		memberOf(`${pos}12outsideChartyA2EmF`, pos),
		memberOf(`${pos}11insideChartyA2EmF`, pos),
		memberOf(`${pos}8rawValueAESgSi_tcfc`, pos),
		{ kind: 'inheritsFrom', source: data, target: 'c:objc(cs)NSObject', targetFallback: 'ObjectiveC.NSObject' },
		{ kind: 'inheritsFrom', source: pie, target: data },
		{ kind: 'inheritsFrom', source: bar, target: data },
		...[`${data}(im)init`, `${data}(im)initWithDataSets:`, `${data}(im)initWithDataSet:`].map((u) => memberOf(u, data)),
		...[`${pie}(im)init`, `${pie}(im)initWithDataSets:`].map((u) => memberOf(u, pie)),
		memberOf(`${bar}(im)init`, bar),
	];
	return { main: true, symbols, relationships };
}

function withTable<T>(table: NativeTable, run: () => T): T {
	tables.set(MOD, table);
	try {
		return run();
	} finally {
		tables.delete(MOD);
	}
}

const chartsTable = () => tableOfGraphs(MOD, [chartsGraph()], { plugin: true, sdkVersion: 'test' });

test("a Swift plugin's nested @objc enums are in its table by their Objective-C names, spelled as Swift nests them", () => {
	const t = chartsTable();
	assert.deepEqual(t.enums.AxisDependency, { swift: 'YAxis.AxisDependency', kind: 'enum', raw: 'Int', cases: { Left: { swift: 'left' }, Right: { swift: 'right' } } });
	assert.deepEqual(t.enums.YAxisLabelPosition, { swift: 'YAxis.LabelPosition', kind: 'enum', raw: 'Int', cases: { OutsideChart: { swift: 'outsideChart' }, InsideChart: { swift: 'insideChart' } } });
});

test('a Swift subclass implementing every designated initializer of its base inherits its convenience ones; one that does not, none', () => {
	withTable(chartsTable(), () => {
		const inherited = lookupInit(MOD, 'PieChartData', 'initWithDataSet');
		assert.equal(inherited?.returns, 'PieChartData');
		assert.deepEqual(inherited?.labels, ['dataSet']);
		assert.equal(lookupInit(MOD, 'BarChartData', 'initWithDataSet'), null);
		assert.equal(lookupInit(MOD, 'BarChartData', 'initWithDataSets'), null);
	});
});

/** `code` translated as a lenient plugin's, with `dts` the typings of the native module whose table is `table`. */
function pluginSwift(code: string, dts: string, table: NativeTable): string {
	return withTable(table, () => {
		const dtsFile = `/objc!${MOD}.d.ts`;
		const fileName = '/plugin-case.ts';
		const options: ts.CompilerOptions = { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ESNext, strict: false, experimentalDecorators: true };
		const host = ts.createCompilerHost(options);
		const getSourceFile = host.getSourceFile.bind(host);
		const fileExists = host.fileExists.bind(host);
		const readFile = host.readFile.bind(host);
		host.getSourceFile = (name, lang) => (name === dtsFile ? ts.createSourceFile(name, dts, lang, true) : name === fileName ? ts.createSourceFile(name, code, lang, true) : getSourceFile(name, lang));
		host.fileExists = (name) => name === dtsFile || name === fileName || fileExists(name);
		host.readFile = (name) => (name === dtsFile ? dts : name === fileName ? code : readFile(name));
		const program = ts.createProgram([dtsFile, fileName], options, host);
		const sf = program.getSourceFile(fileName)!;
		const checker = program.getTypeChecker();
		const translator = new Translator(checker, new Map(), [sf], { lenient: true, pluginFiles: [fileName], properties: collectProperties(checker, [sf]) });
		return translator.module(sf).code;
	});
}

const DTS = `
	declare function NativeClass(): ClassDecorator;
	declare const interop: { types: { void: any; id: any } };
	declare class NSObject { static alloc(): NSObject; init(): this; }
	declare class ChartData extends NSObject { initWithDataSet(dataSet: any): this; initWithDataSets(dataSets: any[]): this; }
	declare class PieChartData extends ChartData { }
	declare const enum AxisDependency { Left = 0, Right = 1 }
	declare class Recognizer extends NSObject { static alloc(): Recognizer; initWithTargetAction(target: any, action: string): this; }
`;

test('app code reaches a nested @objc enum, an inherited convenience initializer, and an exposed method named by its selector', () => {
	const table = chartsTable();
	table.classes.NSObject = { swift: 'NSObject', kind: 'class', module: MOD, instance: {}, static: {}, constructors: {}, inits: {} };
	const target = { kind: 'init' as const, swift: 'init', labels: ['target', 'action'], params: ['Any?', 'Selector?'], returns: 'Recognizer', selector: 'initWithTarget:action:' };
	table.classes.Recognizer = { swift: 'Recognizer', kind: 'class', module: MOD, base: 'NSObject', instance: {}, static: {}, constructors: {}, inits: { initWithTargetAction: target } };
	const swift = pluginSwift(
		`
		@NativeClass()
		export class PanTarget extends NSObject {
			public static ObjCExposedMethods = {
				'handlePan:': { returns: interop.types.void, params: [interop.types.id] },
				'tapped:': { returns: interop.types.void, params: [interop.types.id] },
			};
			owner: any;
			public 'handlePan:'(recognizer: any): void {
				if (this.owner) this.owner._handlePan(recognizer);
			}
			public 'tapped:'(recognizer: any): void {
				this.count++;
			}
			count = 0;
		}
		export function wire(t: PanTarget): Recognizer {
			return Recognizer.alloc().initWithTargetAction(t, 'handlePan:');
		}
		export function right(): AxisDependency {
			return AxisDependency.Right;
		}
		export function pie(dataSet: any): PieChartData {
			return PieChartData.alloc().initWithDataSet(dataSet);
		}
		`,
		DTS,
		table,
	);
	assert.match(swift, /YAxis\.AxisDependency\.right/);
	assert.match(swift, /PieChartData\(dataSet: /);
	assert.match(swift, /@objc\(handlePan:\) public nonisolated func __objc_handlePan\(/);
	assert.match(swift, /\bfunc handlePan\(/);
	assert.match(swift, /@objc\(tapped:\) func tapped\(/);
	assert.match(swift, /NSSelectorFromString\("handlePan:"\)/);
});
