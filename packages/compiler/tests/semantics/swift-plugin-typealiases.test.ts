// A Swift plugin framework's typealiases as its symbol graph gives them (`NSUIColor`, a class's nested `Block`), and
// lenient app code passing values and closures where its declarations use them.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import ts from 'typescript';
import { Translator } from '../../src/swift/translator.ts';
import { tableOfGraphs, tables, type SymbolGraph } from '../../src/swift/native/sdk-tables.ts';
import type { NativeTable } from '../../src/swift/native/sdk-types.ts';
import { collectProperties } from '../../src/program/properties.ts';

const MOD = '__TestAliases';

type Frag = [kind: string, spelling: string, precise?: string];
const frags = (list: Frag[]) => list.map(([kind, spelling, precise]) => ({ kind, spelling, ...(precise ? { preciseIdentifier: precise } : {}) }));
const sym = (usr: string, kind: string, path: string[], decl: Frag[], extra: Record<string, unknown> = {}) => ({ identifier: { precise: usr }, kind: { identifier: kind }, pathComponents: path, accessLevel: 'public', declarationFragments: frags(decl), ...extra });
const memberOf = (source: string, target: string) => ({ kind: 'memberOf', source, target });

/** What DGCharts' symbol graph has of these declarations, the USRs as swift-symbolgraph-extract writes them. */
function chartsGraph(): SymbolGraph {
	const m = `c:@M@${MOD}`;
	const color = 's:8DGCharts9NSUIColora';
	const dataSet = `${m}@objc(cs)ChartBaseDataSet`;
	const axisFmt = `${m}@objc(cs)ChartDefaultAxisValueFormatter`;
	const axisBlock = 's:8DGCharts25DefaultAxisValueFormatterC5Blocka';
	const fillFmt = `${m}@objc(cs)ChartDefaultFillFormatter`;
	const fillBlock = 's:8DGCharts20DefaultFillFormatterC5Blocka';
	const cls = (usr: string, swift: string, objc: string) => sym(usr, 'swift.class', [swift], [['attribute', `@objc(${objc})`], ['text', ' '], ['keyword', 'class'], ['text', ' '], ['identifier', swift]]);
	const blockParam = (owner: string, ownerUsr: string, alias: string): Frag[] => [['typeIdentifier', owner, ownerUsr], ['text', '.'], ['typeIdentifier', 'Block', alias]];
	const blockInit = (usr: string, owner: string, ownerUsr: string, alias: string, kind: string, name: string, returns?: Frag[]) =>
		sym(usr, kind, [owner, `${name}(block:)`], [['attribute', '@objc'], ['text', ' '], ...(kind === 'swift.init' ? [['keyword', 'init'] as Frag] : [['keyword', 'class'] as Frag, ['text', ' '] as Frag, ['keyword', 'func'] as Frag, ['text', ' '] as Frag, ['identifier', name] as Frag]), ['text', '('], ['externalParam', 'block'], ['text', ': '], ['attribute', '@escaping '], ...blockParam(owner, ownerUsr, alias), ['text', ')'], ...(returns ? [['text', ' -> '] as Frag, ...returns] : [])], {
			functionSignature: { parameters: [{ name: 'block', declarationFragments: frags([['identifier', 'block'], ['text', ': '], ...blockParam(owner, ownerUsr, alias)]) }], ...(returns ? { returns: frags(returns) } : {}) },
		});
	const symbols = [
		sym(color, 'swift.typealias', ['NSUIColor'], [['keyword', 'typealias'], ['text', ' '], ['identifier', 'NSUIColor'], ['text', ' = '], ['typeIdentifier', 'UIColor', 'c:objc(cs)UIColor']]),
		cls(dataSet, 'ChartBaseDataSet', 'ChartBaseDataSet'),
		sym(`${dataSet}(py)valueTextColor`, 'swift.property', ['ChartBaseDataSet', 'valueTextColor'], [['keyword', 'var'], ['text', ' '], ['identifier', 'valueTextColor'], ['text', ': '], ['typeIdentifier', 'NSUIColor', color], ['text', ' { '], ['keyword', 'get'], ['text', ' '], ['keyword', 'set'], ['text', ' }']]),
		sym(`${dataSet}(py)highlightColor`, 'swift.property', ['ChartBaseDataSet', 'highlightColor'], [['keyword', 'var'], ['text', ' '], ['identifier', 'highlightColor'], ['text', ': '], ['typeIdentifier', 'NSUIColor', color], ['text', '?']]),
		cls(axisFmt, 'DefaultAxisValueFormatter', 'ChartDefaultAxisValueFormatter'),
		sym(axisBlock, 'swift.typealias', ['DefaultAxisValueFormatter', 'Block'], [['keyword', 'typealias'], ['text', ' '], ['identifier', 'Block'], ['text', ' = ('], ['typeIdentifier', 'Double', 's:Sd'], ['text', ', '], ['typeIdentifier', 'AxisBase', `${m}@objc(cs)ChartAxisBase`], ['text', '?) -> '], ['typeIdentifier', 'String', 's:SS']]),
		blockInit(`${axisFmt}(im)initWithBlock:`, 'DefaultAxisValueFormatter', axisFmt, axisBlock, 'swift.init', 'init'),
		cls(fillFmt, 'DefaultFillFormatter', 'ChartDefaultFillFormatter'),
		sym(fillBlock, 'swift.typealias', ['DefaultFillFormatter', 'Block'], [['keyword', 'typealias'], ['text', ' '], ['identifier', 'Block'], ['text', ' = ('], ['keyword', 'any'], ['text', ' '], ['typeIdentifier', 'LineChartDataSetProtocol', `${m}@objc(pl)ChartLineChartDataSetProtocol`], ['text', ', '], ['keyword', 'any'], ['text', ' '], ['typeIdentifier', 'LineChartDataProvider', `${m}@objc(pl)ChartLineChartDataProvider`], ['text', ') -> '], ['typeIdentifier', 'CGFloat', 's:14CoreFoundation7CGFloatV']]),
		blockInit(`${fillFmt}(cm)withBlock:`, 'DefaultFillFormatter', fillFmt, fillBlock, 'swift.type.method', 'with', [['typeIdentifier', 'DefaultFillFormatter', fillFmt], ['text', '?']]),
	];
	const relationships = [
		memberOf(`${dataSet}(py)valueTextColor`, dataSet),
		memberOf(`${dataSet}(py)highlightColor`, dataSet),
		memberOf(axisBlock, axisFmt),
		memberOf(`${axisFmt}(im)initWithBlock:`, axisFmt),
		memberOf(fillBlock, fillFmt),
		memberOf(`${fillFmt}(cm)withBlock:`, fillFmt),
		...[dataSet, axisFmt, fillFmt].map((source) => ({ kind: 'inheritsFrom', source, target: 'c:objc(cs)NSObject', targetFallback: 'ObjectiveC.NSObject' })),
	];
	return { main: true, symbols, relationships };
}

const chartsTable = () => tableOfGraphs(MOD, [chartsGraph()], { plugin: true, sdkVersion: 'test' });

test("a Swift plugin's typealiases are spelled as the types they name in its members' types", () => {
	const t = chartsTable();
	assert.equal((t.classes.ChartBaseDataSet.instance.valueTextColor as { type: string }).type, 'UIColor');
	assert.equal((t.classes.ChartBaseDataSet.instance.highlightColor as { type: string }).type, 'UIColor?');
	assert.deepEqual(t.classes.ChartDefaultAxisValueFormatter.inits.initWithBlock.params, ['(Double, AxisBase?) -> String']);
	const withBlock = t.classes.ChartDefaultFillFormatter.static.withBlock as { params: string[]; returns: string };
	assert.deepEqual(withBlock.params, ['(any LineChartDataSetProtocol, any LineChartDataProvider) -> CGFloat']);
	assert.equal(withBlock.returns, 'DefaultFillFormatter?');
});

/** `code` translated as a lenient plugin's, with `dts` the typings of the native module whose table is `table`. */
function pluginSwift(code: string, dts: string, table: NativeTable): string {
	tables.set(MOD, table);
	try {
		const dtsFile = `/objc!${MOD}.d.ts`;
		const fileName = '/plugin-case.ts';
		const options: ts.CompilerOptions = { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ESNext, strict: true, experimentalDecorators: true };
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
	} finally {
		tables.delete(MOD);
	}
}

const DTS = `
	declare class NSObject { static alloc(): NSObject; init(): this; }
	declare class UIColor extends NSObject { static readonly redColor: UIColor; }
	declare class ChartAxisBase extends NSObject { }
	interface LineChartDataSetProtocol { }
	interface LineChartDataProvider { }
	declare class ChartBaseDataSet extends NSObject { valueTextColor: UIColor; highlightColor: UIColor; }
	declare class ChartDefaultAxisValueFormatter extends NSObject { static alloc(): ChartDefaultAxisValueFormatter; initWithBlock(block: (p1: number, p2: ChartAxisBase) => string): this; }
	declare class ChartDefaultFillFormatter extends NSObject { static withBlock(block: (p1: LineChartDataSetProtocol, p2: LineChartDataProvider) => number): ChartDefaultFillFormatter; }
`;

function translated(code: string): string {
	const table = chartsTable();
	table.classes.NSObject = { swift: 'NSObject', kind: 'class', module: MOD, instance: {}, static: {}, constructors: {}, inits: {} };
	table.classes.UIColor = { swift: 'UIColor', kind: 'class', module: MOD, base: 'NSObject', instance: {}, static: { redColor: { kind: 'property', swift: 'red', type: 'UIColor', readonly: true } }, constructors: {}, inits: {} };
	table.classes.ChartAxisBase = { swift: 'AxisBase', kind: 'class', module: MOD, base: 'NSObject', instance: {}, static: {}, constructors: {}, inits: {} };
	return pluginSwift(code, DTS, table);
}

test('lenient code assigning a color that may be missing to a property a typealias types present unwraps it', () => {
	const swift = translated(`
		function toColor(c: string): UIColor | undefined {
			if (!c) return undefined;
			return UIColor.redColor;
		}
		export function style(dataSet: ChartBaseDataSet, c: string): void {
			if (c) dataSet.valueTextColor = toColor(c);
			if (c) dataSet.highlightColor = toColor(c);
		}
	`);
	assert.match(swift, /\.valueTextColor = toColor\(c\)!\n/);
	assert.match(swift, /\.highlightColor = toColor\(c\)\n/);
});

test('a closure taking fewer parameters than the block a typealias names takes them all, and reports what it throws', () => {
	const swift = translated(`
		export function largeValue(): ChartDefaultAxisValueFormatter {
			return ChartDefaultAxisValueFormatter.alloc().initWithBlock((value: number) => {
				if (value > 1e9) throw new Error('too large');
				return value.toFixed(1);
			});
		}
	`);
	assert.match(swift, /DefaultAxisValueFormatter\(block: [^\n]*\{ \(__b0: Double, __b1: AxisBase\?\) -> String in let value: Double = __b0; return jsReportedOrZero \{ try /);
});

test('a closure for a block a typealias names with protocol parameters and a CGFloat result returns a CGFloat', () => {
	const swift = translated(`
		export function fill(min: number): ChartDefaultFillFormatter {
			return ChartDefaultFillFormatter.withBlock((_ds, _provider) => min);
		}
	`);
	assert.match(swift, /\(__b0: any LineChartDataSetProtocol, __b1: any LineChartDataProvider\) -> CGFloat in /);
	assert.match(swift, /return CGFloat\(/);
});

test('optional-chained 0-arg native method read as property invokes () and types shape field as return type', () => {
	const table = chartsTable();
	table.classes.NSObject = { swift: 'NSObject', kind: 'class', module: MOD, instance: {}, static: {}, constructors: {}, inits: {} };
	table.classes.FIRAdditionalUserInfo = {
		swift: 'AdditionalUserInfo',
		kind: 'class',
		module: MOD,
		base: 'NSObject',
		instance: {
			newUser: { kind: 'method', swift: 'newUser', selector: 'newUser', params: [], labels: [], returns: 'Bool' },
			providerID: { kind: 'property', swift: 'providerID', type: 'String?', readonly: true },
		},
		static: {},
		constructors: {},
		inits: {},
	};
	table.classes.FIRAuthDataResult = {
		swift: 'AuthDataResult',
		kind: 'class',
		module: MOD,
		base: 'NSObject',
		instance: {
			additionalUserInfo: { kind: 'property', swift: 'additionalUserInfo', type: 'AdditionalUserInfo?', readonly: true },
		},
		static: {},
		constructors: {},
		inits: {},
	};
	const dts = `
		declare class NSObject { static alloc(): NSObject; init(): this; }
		declare class FIRAdditionalUserInfo extends NSObject { newUser(): boolean; readonly providerID: string; }
		declare class FIRAuthDataResult extends NSObject { readonly additionalUserInfo: FIRAdditionalUserInfo; }
	`;
	const swift = pluginSwift(
		`
		export function toInfo(authData: FIRAuthDataResult) {
			return {
				newUser: authData?.additionalUserInfo?.newUser,
				providerId: authData?.additionalUserInfo?.providerID,
			};
		}
		`,
		dts,
		table,
	);
	assert.match(swift, /\.additionalUserInfo\?\.newUser\(\)/, `expected 0-arg native method invoked with () in optional chain:\n${swift}`);
	assert.doesNotMatch(swift, /-> Bool/, `object-literal shape field must not stay a function type:\n${swift}`);
});
