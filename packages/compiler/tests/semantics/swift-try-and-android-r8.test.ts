import assert from 'node:assert/strict';
import test from 'node:test';
import ts from 'typescript';
import { Translator as SwiftTranslator } from '../../src/swift/translator.ts';
import { translateModules, addInterfaces } from '../../src/swift/app-modules.ts';
import { Translator as KotlinTranslator } from '../../src/kotlin/translator.ts';
import { translateKotlinModules } from '../../src/kotlin/app-modules.ts';
import { reportingOverride } from '../../src/kotlin/native/bridging.ts';
import { SwiftMarks, stripNestedTry } from '../../src/swift/marks.ts';
import { appKeepRules, kitKeepRules } from '../../src/targets/android/build.ts';
import { buildCompileArgs } from '../../src/cli/runtime.ts';
import { render as renderSwiftTemplate } from '../../src/swift/render.ts';
import { render as renderKotlinTemplate } from '../../src/kotlin/render.ts';
import { DEFAULT_BEHAVIOUR } from '../../src/template/model.ts';

function compileSwift(source: string, lenient = true): string {
	const file = '/app/main.ts';
	const opts: ts.CompilerOptions = {
		target: ts.ScriptTarget.ES2022,
		module: ts.ModuleKind.ESNext,
		moduleResolution: ts.ModuleResolutionKind.Bundler,
		strict: true,
		noEmit: true,
	};
	const host = ts.createCompilerHost(opts);
	const orig = host.getSourceFile.bind(host);
	host.getSourceFile = (name, lang) => (name === file ? ts.createSourceFile(name, source, lang, true) : orig(name, lang));
	host.fileExists = (f) => f === file || ts.sys.fileExists(f);
	host.readFile = (f) => (f === file ? source : ts.sys.readFile(f));
	const program = ts.createProgram([file], opts, host);
	const translator = new SwiftTranslator(program.getTypeChecker(), new Map(), program.getSourceFiles(), { lenient, errors: [] });
	const mods = translateModules(translator, program, [file]);
	addInterfaces(translator, mods);
	return [...mods.map((m) => m.code), translator.shapesCode()].join('\n');
}

function compileKotlin(source: string, dts?: { name: string; source: string }): string {
	const file = '/app/main.ts';
	const opts: ts.CompilerOptions = {
		target: ts.ScriptTarget.ES2022,
		module: ts.ModuleKind.ESNext,
		moduleResolution: ts.ModuleResolutionKind.Bundler,
		strict: true,
		noEmit: true,
		lib: ['lib.es2022.d.ts', 'lib.dom.d.ts'],
	};
	const host = ts.createCompilerHost(opts);
	const orig = host.getSourceFile.bind(host);
	host.getSourceFile = (name, lang) => (name === file ? ts.createSourceFile(name, source, lang, true) : dts && name === dts.name ? ts.createSourceFile(name, dts.source, lang, true) : orig(name, lang));
	host.fileExists = (f) => f === file || (!!dts && f === dts.name) || ts.sys.fileExists(f);
	host.readFile = (f) => (f === file ? source : dts && f === dts.name ? dts.source : ts.sys.readFile(f));
	const roots = dts ? [file, dts.name] : [file];
	const program = ts.createProgram(roots, opts, host);
	const translator = new KotlinTranslator(program.getTypeChecker(), new Map(), program.getSourceFiles(), { lenient: true, errors: [] });
	const mods = translateKotlinModules(translator, program, [file]);
	return mods.map((m) => m.code).join('\n');
}

test('stripNestedTry removes redundant brace-depth-0 try markers while preserving closures, try?, try!, and strings', () => {
	assert.equal(stripNestedTry('jsStringEquals((try self.period.requiredValue()), "week")'), 'jsStringEquals((self.period.requiredValue()), "week")');
	assert.equal(stripNestedTry('self.onValue((try jsCheckedNumber(_event)))'), 'self.onValue((jsCheckedNumber(_event)))');
	assert.equal(stripNestedTry('f((try? g()), (try! h()), retry(1), "try again")'), 'f((try? g()), (try! h()), retry(1), "try again")');
	assert.equal(stripNestedTry('f((try a()), { () throws -> Void in try inner() })'), 'f((a()), { () throws -> Void in try inner() })');
	assert.equal(stripNestedTry('log("val \\(try inner())", (try outer()))'), 'log("val \\(try inner())", (outer()))');

	// Regression guard for 148-prototypes: tried() must preserve marks recorded on raw before stripNestedTry rewrites it.
	const marks = new SwiftMarks();
	const raw = marks.marked('jsArrayOrNil(try jsCall(__f, __p0), as: JSArray<Foo>.self)', { op: 'empty', null: false });
	const wrapped = marks.tried(raw);
	assert.equal(wrapped.code, 'try jsArrayOrNil(jsCall(__f, __p0), as: JSArray<Foo>.self)');
	assert.equal(wrapped.mark?.op, 'try');
	assert.deepEqual(wrapped.mark?.op === 'try' ? wrapped.mark.of.mark : undefined, { op: 'empty', null: false });
});

test('Swift try tightening: Promise executor resolve/reject and String.replace/split(/re/, str) omit unnecessary try', () => {
	const code = compileSwift(`
export function cleanVersion(raw: string | undefined): string {
	return (raw || '').replace(/^v/, '').trim();
}

export function splitParts(raw: string): string[] {
	return raw.split(/\\s+/);
}

export function cleanWithThrowingReplacer(raw: string, fn: (m: string) => string): string {
	return raw.replace(/a/g, fn);
}

export function decodeNumericEntity(raw: string): string {
	return raw.replace(/&#(\\d+);/g, (_match, dec) => String.fromCharCode(dec));
}

export function resolveAwaitedArray(getIds: () => Promise<number[]>): Promise<number[]> {
	return new Promise(async (resolve) => {
		resolve(await getIds());
	});
}

export function makeResolved(): Promise<void> {
	return new Promise((resolve, reject) => {
		if (Math.random() > 0.5) resolve();
		else reject(new Error('nope'));
	});
}
`);
	assert.match(code, /func cleanVersion\(_ raw: String\?\) -> String \{/, `cleanVersion should be non-throwing:\n${code}`);
	assert.match(code, /func splitParts\(_ raw: String\) -> JSArray<String>\?? \{/, `splitParts should be non-throwing:\n${code}`);
	const cleanVersionBody = code.slice(code.indexOf('func cleanVersion'), code.indexOf('func splitParts'));
	assert.doesNotMatch(cleanVersionBody, /try /, `cleanVersion should not emit any try:\n${cleanVersionBody}`);
	assert.doesNotMatch(code, /try jsSplit\(/, `splitParts should not emit try jsSplit:\n${code}`);
	const makeResolvedBody = code.slice(code.indexOf('func makeResolved'));
	assert.doesNotMatch(makeResolvedBody, /try __resolvers\d+\.(resolve|reject)\(/, `Promise executor resolve/reject should not emit try:\n${makeResolvedBody}`);
	assert.doesNotMatch(makeResolvedBody, /try reject\(/, `Promise executor reject should not emit try:\n${makeResolvedBody}`);
	assert.match(code, /func cleanWithThrowingReplacer\([^\n]*\) throws -> String \{/, `throwing replacer must stay throws:\n${code}`);
	assert.match(code, /func decodeNumericEntity\([^\n]*\) throws -> String \{/, `String.fromCharCode(any) replacer must stay throws:\n${code}`);
	assert.match(code, /try jsReplace\(raw, jsRegExpLiteral\("&#/, `String.fromCharCode(any) replace call must emit try:\n${code}`);
	assert.match(code, /try __resolvers\d+\.resolve\(jsObjectRequired\(/, `lenient resolve(await arr) with jsObjectRequired must emit try:\n${code}`);
});

test('Swift try tightening: module-const symbol .key and {}.toString.call(x) omit redundant try/try?', () => {
	const code = compileSwift(`
const nativeSym: unique symbol = Symbol('native');
const nativeToString = {}.toString;
export class Box {
	[nativeSym]: number = 1;
	tag(x: any): boolean {
		return nativeToString.call(x) === '[object ArrayBuffer]';
	}
}
`);
	assert.doesNotMatch(code, /try\?\s+nativeSym\.key/, `direct symbol .key must not emit try?:\n${code}`);
	assert.match(code, /func tag\(_ x: Any\?\) -> Bool \{/, `tag() using {}.toString.call should be non-throwing:\n${code}`);
	assert.doesNotMatch(code, /try jsStrictEquals\(jsObjectToString/, `{}.toString.call must not emit try:\n${code}`);
});

test('Android R8 opt-in shrinking: appKeepRules, kitKeepRules, and --shrink CLI arg wiring', () => {
	const defaultApp = appKeepRules('org.example.app', false);
	assert.equal(defaultApp, '-keep class org.example.app.** { *; }\n');

	const shrunkApp = appKeepRules('org.example.app', true);
	assert.match(shrunkApp, /-keep class org\.example\.app\.MainApplication \{ \*; \}/);
	assert.match(shrunkApp, /-keepnames class org\.example\.app\.\*\*/);
	assert.match(shrunkApp, /-keepclassmembers class org\.example\.app\.\*\*\$Companion \{ \*; \}/);
	assert.doesNotMatch(shrunkApp, /-keep class org\.example\.app\.\*\* \{ \*; \}/);

	const narrowKit = kitKeepRules(true, []);
	assert.match(narrowKit, /public \*\*\* fromJS\(\.\.\.\); public \*\*\* jsView\(\.\.\.\);/);
	assert.doesNotMatch(narrowKit, /-keep class org\.nativescript\.\*\* \{ \*; \}/);

	const args = buildCompileArgs('android', { projectDir: '/tmp/app', projectName: 'MyApp', platformsDir: '/tmp/app/platforms', projectIdentifiers: { android: 'org.example.app' }, initializeProjectData() {} }, { shrink: true }, '/tmp/app/platforms/compiled/android');
	assert.ok(args.includes('--shrink'), `expected --shrink in args: ${args.join(' ')}`);
});

test('Swift kitOverrideEmitsOwn: calling a kit-subclass method with widened any param boxes arrow callbacks', () => {
	const coreFile = '/node_modules/@nativescript/core/index.d.ts';
	const appFile = '/app/canvas-touch.ts';
	const coreDecl = `
export interface EventData { eventName: string; object: any; }
export class Observable {
	addEventListener(eventNames: string, callback: (data: EventData) => void, thisArg?: any, once?: boolean): void;
}
export class View extends Observable {}
`;
	const appSrc = `
import { View } from '@nativescript/core';

export class CustomCanvas extends View {
	callbacks: any[] = [];
	addEventListener(arg: string, callback: any, thisArg?: any): void {
		super.addEventListener(arg, callback, thisArg);
		this.callbacks.push(callback);
	}
}

export function attach(canvas: CustomCanvas, log: (x: any) => void): void {
	canvas.addEventListener('touchstart', (event: any) => log(event));
}
`;
	const opts: ts.CompilerOptions = {
		target: ts.ScriptTarget.ES2022,
		module: ts.ModuleKind.ESNext,
		moduleResolution: ts.ModuleResolutionKind.Bundler,
		strict: true,
		noEmit: true,
		paths: { '@nativescript/core': [coreFile] },
	};
	const files = new Map<string, string>([
		[coreFile, coreDecl],
		[appFile, appSrc],
	]);
	const host = ts.createCompilerHost(opts);
	const orig = host.getSourceFile.bind(host);
	host.getSourceFile = (name, lang) => (files.has(name) ? ts.createSourceFile(name, files.get(name)!, lang, true) : orig(name, lang));
	host.fileExists = (f) => files.has(f) || ts.sys.fileExists(f);
	host.readFile = (f) => files.get(f) ?? ts.sys.readFile(f);
	const program = ts.createProgram([appFile], opts, host);
	const translator = new SwiftTranslator(program.getTypeChecker(), new Map(), program.getSourceFiles(), { lenient: true, errors: [] });
	const mods = translateModules(translator, program, [appFile]);
	const swift = mods.map((m) => m.code).join('\n');
	assert.match(swift, /func addEventListener\(_ arg: String, _ callback: Any\?, _ thisArg: Any\? = nil\)/, `expected subclass own addEventListener:\n${swift}`);
	assert.match(swift, /\.addEventListener\("touchstart", FunctionCell_AnyOpt_to_Void\.script(?:OrNil)?\(/, `expected boxed JSFunctionObject callback (not raw closure) passed to widened Any? param:\n${swift}`);
});

test('Template compaction: consecutive static attrs batch into kitAttrs and Angular Check bindings emit CheckSet/CheckClass without breaking non-Angular templates', () => {
	const ir = {
		name: 'Card',
		file: '/app/card.ts',
		source: '',
		props: [],
		template: [
			{
				kind: 'element' as const,
				tag: 'GridLayout',
				attrs: [
					{ name: 'rows', value: 'auto' },
					{ name: 'columns', value: '*, auto' },
					{ name: 'class', value: 'p-4' },
				],
				events: [],
				children: [
					{
						kind: 'element' as const,
						tag: 'Label',
						attrs: [
							{ name: 'row', value: '0' },
							{ name: 'col', value: '1' },
							{ name: 'text', method: '_b0' },
							{ name: 'class', method: '_b1' },
						],
						events: [],
						children: [],
					},
				],
			},
		],
	};
	const angularBehaviour = { ...DEFAULT_BEHAVIOUR, checkEveryBinding: 'check+onPush' as const, kit: { check: 'Check' } };
	const ktAng = renderKotlinTemplate(ir, new Map(), { behaviour: angularBehaviour }).join('\n');
	const swAng = renderSwiftTemplate(ir, new Map(), () => false, angularBehaviour).join('\n');
	assert.match(ktAng, /\.kitAttrs\("rows", "auto", "columns", "\*, auto", "class", "p-4"\)/);
	assert.match(ktAng, /\.kitAttrs\("row", "0", "col", "1"\)/);
	assert.match(ktAng, /CheckSet\(v\d+, "text"\) \{ this\._b0\(\) \}/);
	assert.match(ktAng, /CheckClass\(v\d+\) \{ this\._b1\(\) \}/);
	assert.match(swAng, /\.kitAttrs\("rows", "auto", "columns", "\*, auto", "class", "p-4"\)/);
	assert.match(swAng, /CheckSet\(v\d+, "text"\) \{ self\._b0\(\) \}/);
	assert.match(swAng, /CheckClass\(v\d+\) \{ self\._b1\(\) \}/);

	// Non-Angular templates (no behaviour.kit.check) must render without throwing and still batch static attrs.
	const ktPlain = renderKotlinTemplate(ir, new Map()).join('\n');
	const swPlain = renderSwiftTemplate(ir, new Map()).join('\n');
	assert.match(ktPlain, /\.kitAttrs\("row", "0", "col", "1"\)/);
	assert.match(swPlain, /\.kitAttrs\("row", "0", "col", "1"\)/);
	assert.doesNotMatch(ktPlain, /CheckSet|CheckClass/);
	assert.doesNotMatch(swPlain, /CheckSet|CheckClass/);
});

test('Kotlin instanceof FormData lowers to jsInstanceOfNamed (never is Any) and reportingOverride uses jsReportHostCallback', () => {
	const kt = compileKotlin(`
		export function isForm(x: unknown): boolean {
			return x instanceof FormData;
		}
	`);
	assert.match(kt, /jsInstanceOfNamed\(x, "FormData"\)/, `expected jsInstanceOfNamed:\n${kt}`);
	assert.doesNotMatch(kt, /\bis Any\b/, `must not lower instanceof FormData to 'is Any':\n${kt}`);

	const override = reportingOverride(
		[
			'    override fun onClick(v: android.view.View?) {',
			'        jsElsewhere(__realm)?.let { return it.later { this.onClick(v) } }',
			'        this.handler()',
			'    }',
		].join('\n'),
		'V',
	);
	assert.match(override, /jsReportHostCallback \{/, `expected jsReportHostCallback for void Java override:\n${override}`);
	assert.doesNotMatch(override, /\bjsReport \{/, `void Java override must use jsReportHostCallback, not jsReport:\n${override}`);
});
