import { test } from 'node:test';
import assert from 'node:assert/strict';
import ts from 'typescript';
import { Translator as SwiftTranslator } from '../../src/swift/translator.ts';
import { registerDeclarationModule } from '../../src/swift/native/sdk.ts';
import { tables as nativeTables } from '../../src/swift/native/sdk-tables.ts';

function swiftOf(source: string): string {
	const file = '/app/main.ts';
	const options: ts.CompilerOptions = {
		target: ts.ScriptTarget.ES2022,
		module: ts.ModuleKind.ESNext,
		strict: true,
		noEmit: true,
	};
	const host = ts.createCompilerHost(options);
	const readLib = host.getSourceFile.bind(host);
	host.getSourceFile = (name, version) => (name === file ? ts.createSourceFile(name, source, version, true) : readLib(name, version));
	const program = ts.createProgram([file], options, host);
	const sf = program.getSourceFile(file)!;
	const translator = new SwiftTranslator(program.getTypeChecker(), new Map(), [sf]);
	return translator.module(sf).code;
}

test('Swift optional chain continuing past a present call does not emit ?. on a non-optional receiver (1186)', () => {
	const swift = swiftOf(`
		export function normalize(): string | undefined {
			return 'b=2&a=1'.split('&')?.sort()?.join('&');
		}
	`);
	assert.match(swift, /\.sort\(\)\.join\("&"\)/, `expected plain .join on non-optional sort() result:\n${swift}`);
	assert.doesNotMatch(swift, /\.sort\(\)\?\.join\(/, `must not emit optional chaining on non-optional JSArray:\n${swift}`);
});

test('Swift computed indexing on an asserted parameter does not force-unwrap a non-optional object (2416)', () => {
	const swift = swiftOf(`
		const KEY = '$k';
		interface Box extends Function {
			[KEY]: any;
		}
		export function readBox(target: any): any {
			return (target as Box)[KEY];
		}
		export function writeBox(target: any, value: any): void {
			(target as Box)[KEY] = value;
		}
	`);
	assert.doesNotMatch(swift, /\)\!\[jsKey:/, `must not force-unwrap non-optional asserted Box receiver:\n${swift}`);
	assert.match(swift, /\[jsKey: KEY\]/, `expected jsKey subscript access:\n${swift}`);
});

test('Swift .call() on a method asserted to a narrower arity invokes the method itself matching its own padded signature', () => {
	const swift = swiftOf(`
		class Painter {
			fillText(text: string, x: number, y: number, maxWidth?: number): void {
				console.log(text, x, y, maxWidth);
			}
		}
		export function draw(ctx: Painter, text: string, x: number, y: number): void {
			(ctx.fillText as (text: string, x: number, y: number) => void).call(ctx, text, x, y);
		}
	`);
	assert.doesNotMatch(swift, /adapting\(.*fillText\)/, `must not wrap fillText in a narrower-arity adapting closure:\n${swift}`);
	assert.match(swift, /FunctionCell_String_Double_Double_DoubleOpt_to_Void[\s\S]*\.f\(text, x, y, nil\)/, `expected 4-param fillText closure matching padded args:\n${swift}`);
});

test('Swift toNumber on narrowed optional number property of Any? interface uses jsGet instead of .prop', () => {
	const file = '/app/main.ts';
	const dts = '/app/types.d.ts';
	const options: ts.CompilerOptions = {
		target: ts.ScriptTarget.ES2022,
		module: ts.ModuleKind.ESNext,
		strict: true,
		noEmit: true,
	};
	const dtsSrc = `export interface Options { width?: number; height?: number; duration?: number; }\n`;
	const mainSrc = `
		import type { Options } from './types';
		export function ratio(options: Options, gcd: number): number {
			if (options.width && options.height) {
				return options.width / gcd;
			}
			return options.duration ? options.duration / 1000 : 4;
		}
	`;
	const host = ts.createCompilerHost(options);
	const readLib = host.getSourceFile.bind(host);
	host.getSourceFile = (name, version) =>
		name === file ? ts.createSourceFile(name, mainSrc, version, true)
		: name === dts ? ts.createSourceFile(name, dtsSrc, version, true)
		: readLib(name, version);
	host.fileExists = (name) => name === file || name === dts || ts.sys.fileExists(name);
	const program = ts.createProgram([file, dts], { ...options, strict: false }, host);
	const sf = program.getSourceFile(file)!;
	const swift = new SwiftTranslator(program.getTypeChecker(), new Map(), [sf]).module(sf).code;
	assert.doesNotMatch(swift, /\boptions\.(width|height|duration)\b/, `must not emit direct .prop on Any? interface parameter:\n${swift}`);
	assert.match(swift, /jsGet\(options, "width"\)/, `expected jsGet(options, "width"):\n${swift}`);
	assert.match(swift, /jsGet\(options, "duration"\)/, `expected jsGet(options, "duration"):\n${swift}`);
});

test('Swift return of untyped Promise from Promise<T> function adopts via jsPromiseOf instead of JSPromise.resolve', () => {
	const swift = swiftOf(`
		class Info {
			label = '';
			static from(v: any): Info | null { return v ? new Info() : null; }
		}
		export function load(native: any): Promise<Info> {
			const ret = native?.getInfo();
			if (ret) return ret.then((x: any) => Info.from(x));
			return Promise.resolve(new Info());
		}
	`);
	assert.match(swift, /try jsPromiseOf\(jsCallMethod\(ret, "then"/, `expected jsPromiseOf for untyped promise return:\n${swift}`);
	assert.doesNotMatch(swift, /JSPromise<Info>\.resolve\([^)]*jsCallMethod\(ret, "then"/, `must not wrap untyped promise return in JSPromise.resolve:\n${swift}`);
});

test('Swift erased generic returning T | null does not double-unwrap .optional.jsAny', () => {
	const swift = swiftOf(`
		interface User { id: string }
		function loadJson<T>(raw: string): T | null {
			try { return raw ? (JSON.parse(raw) as T) : null; } catch { return null; }
		}
		export function read(raw: string): User | null {
			return loadJson<User>(raw);
		}
	`);
	assert.doesNotMatch(swift, /\.optional\.jsAny\b/, `must not emit .optional.jsAny on erased JSNullish call:\n${swift}`);
});

test('Swift optional chains across non-optional native iOS properties emit dot instead of ?.', () => {
	const file = '/app/main.ts';
	const dts = '/app/ios.d.ts';
	const options: ts.CompilerOptions = {
		target: ts.ScriptTarget.ES2022,
		module: ts.ModuleKind.ESNext,
		strict: true,
		noEmit: true,
	};
	const dtsSrc = `
		declare class CALayer { mask: CALayer | null; }
		declare class UIView { readonly layer: CALayer; }
		declare class UIEdgeInsets { top: number; }
		declare class UIWindow { readonly safeAreaInsets: UIEdgeInsets; }
		declare class UIApplication {
			static sharedApplication: UIApplication;
			registerForRemoteNotifications(): void;
		}
		declare enum AVSpeechSynthesisVoiceQuality { Default = 1, Enhanced = 2 }
		declare class AVSpeechSynthesisVoice { readonly quality: AVSpeechSynthesisVoiceQuality; }
	`;
	const mainSrc = `
		export function hasMask(v: UIView | null): boolean {
			return Boolean(v?.layer?.mask);
		}
		export function topInset(w: UIWindow | null): number {
			return w?.safeAreaInsets?.top ?? 0;
		}
		export function registerPush(): void {
			UIApplication?.sharedApplication?.registerForRemoteNotifications?.();
		}
		export function voiceQuality(v: AVSpeechSynthesisVoice): number {
			return v?.quality;
		}
	`;
	const host = ts.createCompilerHost(options);
	const readLib = host.getSourceFile.bind(host);
	host.getSourceFile = (name, version) =>
		name === file ? ts.createSourceFile(name, mainSrc, version, true)
		: name === dts ? ts.createSourceFile(name, dtsSrc, version, true)
		: readLib(name, version);
	host.fileExists = (name) => name === file || name === dts || ts.sys.fileExists(name);
	const program = ts.createProgram([file, dts], { ...options, strict: false }, host);
	const sf = program.getSourceFile(file)!;
	const swift = new SwiftTranslator(program.getTypeChecker(), new Map(), [sf]).module(sf).code;
	assert.doesNotMatch(swift, /\.layer\?\.mask\b/, `must not emit ?. on non-optional CALayer:\n${swift}`);
	assert.doesNotMatch(swift, /\.safeAreaInsets\?\.top\b/, `must not emit ?. on non-optional UIEdgeInsets:\n${swift}`);
	assert.doesNotMatch(swift, /UIApplication\.shared\?\.registerForRemoteNotifications/, `must not emit ?. on non-optional UIApplication.shared:\n${swift}`);
	assert.doesNotMatch(swift, /as\?\s*AVSpeechSynthesisVoiceQuality\)\.rawValue/, `must not read .rawValue directly on optional native enum:\n${swift}`);
});

test('Swift non-strict app optional chains past non-optional properties and string ?.length compile safely', () => {
	const file = '/app/main.ts';
	const options: ts.CompilerOptions = {
		target: ts.ScriptTarget.ES2022,
		module: ts.ModuleKind.ESNext,
		strict: false,
		noEmit: true,
	};
	const src = `
		class Child { childID: string = ''; }
		class Session {
			get currentChild(): Child {
				if (Math.random() < 0) throw new Error('missing');
				return new Child();
			}
			set currentChild(_v: Child) {}
		}
		class Service {
			session: Session;
			getText(): string { return 'hi'; }
			readChildId(): string {
				return this.session?.currentChild?.childID;
			}
			hasText(): boolean {
				return this.getText()?.length > 0;
			}
		}
		export { Service };
	`;
	const host = ts.createCompilerHost(options);
	const readLib = host.getSourceFile.bind(host);
	host.getSourceFile = (name, version) => (name === file ? ts.createSourceFile(name, src, version, true) : readLib(name, version));
	host.fileExists = (name) => name === file || ts.sys.fileExists(name);
	const program = ts.createProgram([file], options, host);
	const sf = program.getSourceFile(file)!;
	const swift = new SwiftTranslator(program.getTypeChecker(), new Map(), [sf]).module(sf).code;
	assert.doesNotMatch(swift, /__getThrowing_currentChild\(\)\?\.childID/, `must not emit ?. on non-optional getter in open chain:\n${swift}`);
	assert.match(swift, /__getThrowing_currentChild\(\)\.childID/, `expected .childID on non-optional getter in open chain:\n${swift}`);
	assert.match(swift, /as String\?\)\.map \{ Double\(\$0\.utf16\.count\) \}/, `expected (expr as String?).map for ?.length on non-optional String:\n${swift}`);
});

test('Swift lenient plugin untyped override params bind optional ref and erased async overrides do not force-unwrap or double-convert', () => {
	const pluginFile = '/app/plugin.ts';
	const appFile = '/app/app.ts';
	const options: ts.CompilerOptions = {
		target: ts.ScriptTarget.ES2022,
		module: ts.ModuleKind.ESNext,
		strict: false,
		noEmit: true,
	};
	const pluginSrc = `
		export class Tween {
			constructor(public v: number) {}
		}
		export abstract class Job {
			onAnimationEnd(animation: Tween) { void animation; }
		}
		export class SubJob extends Job {
			onAnimationEnd(animation: any) { void animation; }
		}
		export abstract class WebBase {
			abstract executeJavaScript<T>(code: string): Promise<T>;
		}
		export class WebImpl extends WebBase {
			async executeJavaScript<T>(code: string): Promise<T> {
				return code as any;
			}
			getTitle(): Promise<string> {
				return this.executeJavaScript<string>('document.title');
			}
		}
	`;
	const appSrc = `
		import { WebImpl } from './plugin';
		export function readTitle(w: WebImpl): Promise<string> {
			return w.executeJavaScript<string>('document.title').then((s) => s);
		}
	`;
	const host = ts.createCompilerHost(options);
	const readLib = host.getSourceFile.bind(host);
	host.getSourceFile = (name, version) =>
		name === pluginFile ? ts.createSourceFile(name, pluginSrc, version, true)
		: name === appFile ? ts.createSourceFile(name, appSrc, version, true)
		: readLib(name, version);
	host.fileExists = (name) => name === pluginFile || name === appFile || ts.sys.fileExists(name);
	const program = ts.createProgram([pluginFile, appFile], options, host);
	const pSf = program.getSourceFile(pluginFile)!;
	const aSf = program.getSourceFile(appFile)!;
	const translator = new SwiftTranslator(program.getTypeChecker(), new Map(), [pSf, aSf], { pluginFiles: [pluginFile], lenientFiles: [pluginFile] });
	const pluginSwift = translator.module(pSf).code;
	const appSwift = translator.module(aSf).code;
	assert.match(pluginSwift, /let animation: Tween\? = /, `expected lenient optional binding for widened override param:\n${pluginSwift}`);
	assert.doesNotMatch(pluginSwift, /let animation: Tween = /, `must not bind non-optional Tween from optional downcast:\n${pluginSwift}`);
	assert.doesNotMatch(pluginSwift, /executeJavaScript\([^)]*\)\!\)/, `must not force-unwrap non-optional JSPromise in plugin:\n${pluginSwift}`);
	assert.doesNotMatch(appSwift, /executeJavaScript\([^)]*\)\!\)/, `must not force-unwrap non-optional JSPromise in app:\n${appSwift}`);
	assert.doesNotMatch(appSwift, /jsPromiseOf\(\([^)]*executeJavaScript[^)]*\)\.then/, `must not double-convert erased promise override:\n${appSwift}`);
});

test('Swift parenthesized assignment expressions do not force-unwrap optional RHS reads (1193, 54)', () => {
	const swift = swiftOf(`
		export function drain(queue: string[]): number {
			let item: string | undefined;
			let n = 0;
			while ((item = queue[0]) && n < 5) {
				queue.shift();
				n++;
			}
			return n;
		}
	`);
	assert.doesNotMatch(swift, /return item!/, `must not force-unwrap optional item in assignment IIFE:\n${swift}`);
	assert.match(swift, /-> String\? in item = queue\.element\(0\); return item/, `expected optional String? return from assignment IIFE:\n${swift}`);
});

test('Swift JSNullish<T> boxed into Any? preserves null vs undefined via .jsAny (993)', () => {
	const file = '/app/main.ts';
	const options: ts.CompilerOptions = { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ESNext, strict: true, noEmit: true };
	const source = `
		function annotated(k: number): string | null | undefined {
			return k === 0 ? null : k === 1 ? undefined : 'a';
		}
		export const g: any = annotated;
		export const check = (x: unknown) => x === null || x === undefined;
	`;
	const host = ts.createCompilerHost(options);
	const readLib = host.getSourceFile.bind(host);
	host.getSourceFile = (name, version) => (name === file ? ts.createSourceFile(name, source, version, true) : readLib(name, version));
	const program = ts.createProgram([file], options, host);
	const sf = program.getSourceFile(file)!;
	const translator = new SwiftTranslator(program.getTypeChecker(), new Map(), [sf]);
	translator.module(sf);
	const cells = translator.cellsCode().map((c) => c.code).join('\n');
	assert.match(cells, /FunctionCell_DoubleOpt_to_JSNullish_String[\s\S]*\.jsAny/, `expected .jsAny on JSNullish return in FunctionCell.script:\n${cells}`);
	assert.doesNotMatch(cells, /FunctionCell_DoubleOpt_to_JSNullish_String[\s\S]*\.optional/, `must not collapse JSNullish .null to nil via .optional in FunctionCell.script:\n${cells}`);
});

test('Swift lenient optional calls and optional chain continuations preserve ? without jsCallable or ! (2265, 424, 1203)', () => {
	const pluginFile = '/app/plugin.ts';
	const appFile = '/app/app.ts';
	const options: ts.CompilerOptions = { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ESNext, strict: false, noEmit: true };
	const pluginSrc = `
		export class Field {
			listeners: string[] = [];
		}
		export class Holder {
			timeField: Field;
			transform?: (y: number) => number;
			count(): number {
				return this.timeField?.listeners.length ?? -1;
			}
			shown(v: number): string {
				return String(this.transform?.(v));
			}
			through(p: ((y: number) => number) | undefined, v: number): number | undefined {
				return p?.(v);
			}
		}
	`;
	const appSrc = `
		import { Holder } from './plugin';
		export function run(h: Holder) {
			return [h.count(), h.shown(1), h.through(undefined, 1)];
		}
	`;
	const host = ts.createCompilerHost(options);
	const readLib = host.getSourceFile.bind(host);
	host.getSourceFile = (name, version) =>
		name === pluginFile ? ts.createSourceFile(name, pluginSrc, version, true)
		: name === appFile ? ts.createSourceFile(name, appSrc, version, true)
		: readLib(name, version);
	host.fileExists = (name) => name === pluginFile || name === appFile || ts.sys.fileExists(name);
	const program = ts.createProgram([pluginFile, appFile], options, host);
	const sf = program.getSourceFile(pluginFile)!;
	const aSf = program.getSourceFile(appFile)!;
	const swift = new SwiftTranslator(program.getTypeChecker(), new Map(), [sf, aSf], { pluginFiles: [pluginFile], lenientFiles: [pluginFile] }).module(sf).code;
	assert.doesNotMatch(swift, /listeners\)!\.length/, `must not force-unwrap optional chain continuation:\n${swift}`);
	assert.match(swift, /listeners\?\.length/, `expected optional chain continuation ?.length:\n${swift}`);
	assert.doesNotMatch(swift, /jsCallable\((?:self\.transform|p),/, `must not wrap optional-call callee in jsCallable:\n${swift}`);
	assert.match(swift, /self\.transform\?\(v\)/, `expected optional call self.transform?(v):\n${swift}`);
	assert.match(swift, /p\?\(v\)/, `expected optional call p?(v):\n${swift}`);
});

test('Swift non-strict untyped variable narrowed to class throws via jsUnwrap instead of force-casting as! (1803)', () => {
	const file = '/app/main.ts';
	const options: ts.CompilerOptions = { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ESNext, strict: false, noImplicitAny: true, noEmit: true };
	const source = `
		var r = /./y;
		var match;
		match = r.exec('abc');
		console.log(match.length);
	`;
	const host = ts.createCompilerHost(options);
	const readLib = host.getSourceFile.bind(host);
	host.getSourceFile = (name, version) => (name === file ? ts.createSourceFile(name, source, version, true) : readLib(name, version));
	const program = ts.createProgram([file], options, host);
	const sf = program.getSourceFile(file)!;
	const mod = new SwiftTranslator(program.getTypeChecker(), new Map(), [sf], { lenientApp: true }).module(sf);
	const swift = `${mod.code}\n${mod.init.join('\n')}`;
	assert.doesNotMatch(swift, /as! JSMatch/, `must not force-cast nullable narrowed untyped var with as!:\n${swift}`);
	assert.match(swift, /jsUnwrap\(\(jsIdentity\(jsFlat\(match\)\) as\? JSMatch\), "length"\)\.length/, `expected jsUnwrap + jsIdentity on nullable narrowed untyped var:\n${swift}`);
});

test('Swift untyped-narrowed shapes/protocols keep view conversion and non-optional library params avoid ?( (34, 1389, 1398, 1876)', () => {
	const file = '/app/main.ts';
	const options: ts.CompilerOptions = { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ESNext, strict: true, noEmit: true };
	const source = `
		interface Runner {
			run(): string;
		}
		class Walker implements Runner {
			run(): string { return 'walk'; }
		}
		class Other {
			run(): string { return 'other'; }
		}
		export function go(x: Other | Runner): string {
			if (x instanceof Other) return x.run();
			return x.run();
		}
		export const w = new Walker();
	`;
	const host = ts.createCompilerHost(options);
	const readLib = host.getSourceFile.bind(host);
	host.getSourceFile = (name, version) => (name === file ? ts.createSourceFile(name, source, version, true) : readLib(name, version));
	const program = ts.createProgram([file], options, host);
	const sf = program.getSourceFile(file)!;
	const swift = new SwiftTranslator(program.getTypeChecker(), new Map(), [sf]).module(sf).code;
	assert.match(swift, /RunnerObject\(jsObject:/, `expected protocol narrowing to keep RunnerObject(jsObject:) conversion:\n${swift}`);
	assert.match(swift, /jsIdentity\(jsFlat\(x\)\)/, `expected concrete class narrowing to unwrap shape stand-ins via jsIdentity:\n${swift}`);

	const libSrc = `
		function finish(done: (ok: boolean) => void, ok: boolean) {
			done?.(ok);
		}
		finish((ok) => void ok, true);
	`;
	const libOpts: ts.CompilerOptions = { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ESNext, strict: false, noEmit: true };
	const libHost = ts.createCompilerHost(libOpts);
	const libRead = libHost.getSourceFile.bind(libHost);
	libHost.getSourceFile = (name, version) => (name === file ? ts.createSourceFile(name, libSrc, version, true) : libRead(name, version));
	const libProg = ts.createProgram([file], libOpts, libHost);
	const libSf = libProg.getSourceFile(file)!;
	const libSwift = new SwiftTranslator(libProg.getTypeChecker(), new Map(), [libSf], { lenientFiles: [file] }).module(libSf).code;
	assert.doesNotMatch(libSwift, /done\?\(ok\)/, `must not emit optional call ?( on non-optional Swift parameter:\n${libSwift}`);
});

test('Unified Swift emitted-shape tracking classifies presence & kind accurately across strict, lenient, and library modes', () => {
	const file = '/app/shapes.ts';
	const options: ts.CompilerOptions = { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ESNext, strict: true, noEmit: true };
	const source = `
		interface Proto { ping(): void; }
		interface DataShape { label: string; }
		class Box implements Proto { ping(): void {} }
		export function probe(
			reqFn: (n: number) => void,
			optFn: ((n: number) => void) | undefined,
			box: Box,
			shape: DataShape,
			proto: Proto,
			raw: any,
		): void {
			reqFn?.(1);
			optFn?.(1);
			void box;
			void shape;
			void proto;
			void raw;
		}
	`;
	const host = ts.createCompilerHost(options);
	const readLib = host.getSourceFile.bind(host);
	host.getSourceFile = (name, version) => (name === file ? ts.createSourceFile(name, source, version, true) : readLib(name, version));
	const program = ts.createProgram([file], options, host);
	const sf = program.getSourceFile(file)!;
	const tr = new SwiftTranslator(program.getTypeChecker(), new Map(), [sf]);
	tr.module(sf);

	assert.deepEqual(tr.swiftTypeShape('String'), { presence: 'present', kind: 'value', baseType: 'String' });
	assert.deepEqual(tr.swiftTypeShape('String?'), { presence: 'optional', kind: 'value', baseType: 'String' });
	assert.deepEqual(tr.swiftTypeShape('Box!'), { presence: 'iuo', kind: 'class', baseType: 'Box' });
	assert.deepEqual(tr.swiftTypeShape('JSNullish<String>'), { presence: 'nullish', kind: 'value', baseType: 'String' });
	assert.deepEqual(tr.swiftTypeShape('Any?'), { presence: 'any', kind: 'value', baseType: 'Any' });
	assert.deepEqual(tr.swiftTypeShape('(Double) -> Void'), { presence: 'present', kind: 'function', baseType: '(Double) -> Void' });
	assert.deepEqual(tr.swiftTypeShape('((Double) -> Void)?'), { presence: 'optional', kind: 'function', baseType: '((Double) -> Void)' });
	assert.equal(tr.swiftTypeShape('Proto').kind, 'protocol');
	assert.equal(tr.swiftTypeShape('DataShape').kind, 'shape');
	assert.equal(tr.swiftTypeShape('Box').kind, 'class');

	// Verify SwiftMarks propagates emitted shapes through cast/unwrap/orNil helpers.
	const optCast = tr.marks.castCode('raw', 'Box', 'as?');
	assert.equal(tr.marks.shapeOf(optCast)?.presence, 'optional');
	const forcedCast = tr.marks.castCode('raw', 'Box', 'as!');
	assert.equal(tr.marks.shapeOf(forcedCast)?.presence, 'present');
	const unwrapped = tr.marks.unwrappedCode(optCast);
	assert.equal(tr.marks.shapeOf(unwrapped)?.presence, 'present');
	assert.equal(tr.marks.shapeOf(tr.marks.orNil(optCast))?.presence, 'any');
});

test('Swift parenthesized assignment with non-null assertion (action = actions.shift()!) does not force-unwrap return value', () => {
	const file = '/app/scheduler.ts';
	const source = `
		class AsyncAction {
			execute(): any { return undefined; }
		}
		export class AsyncScheduler {
			actions: AsyncAction[] = [];
			flush(action: AsyncAction): void {
				const { actions } = this;
				do {
					if (action.execute()) break;
				} while ((action = actions.shift()!));
			}
			drainStrict(): void {
				let item: AsyncAction | undefined;
				while ((item = this.actions.shift()!)) {
					item.execute();
				}
			}
		}
	`;
	const options: ts.CompilerOptions = {
		target: ts.ScriptTarget.ES2022,
		module: ts.ModuleKind.ESNext,
		strict: true,
		noEmit: true,
	};
	const host = ts.createCompilerHost(options);
	const readLib = host.getSourceFile.bind(host);
	host.getSourceFile = (name, version) => (name === file ? ts.createSourceFile(name, source, version, true) : readLib(name, version));
	const program = ts.createProgram([file], options, host);
	const sf = program.getSourceFile(file)!;

	// Lenient mode (plugin/RxJS compilation): parameter `action` must return `AsyncAction?` without `action!`.
	const lenientSwift = new SwiftTranslator(program.getTypeChecker(), new Map(), [sf], { lenient: true }).module(sf).code;
	assert.doesNotMatch(lenientSwift, /return action!/, `must not force-unwrap action! when actions.shift() may return nil:\n${lenientSwift}`);
	assert.match(lenientSwift, /-> AsyncAction\? in .*action = .*\.shift\(\)\)?; return action\b/, `expected optional AsyncAction? return in lenient loop:\n${lenientSwift}`);

	// Strict mode (`let item: AsyncAction | undefined`): must return `AsyncAction?` without `item!`.
	const strictSwift = new SwiftTranslator(program.getTypeChecker(), new Map(), [sf]).module(sf).code;
	assert.doesNotMatch(strictSwift, /return item!/, `must not force-unwrap item! when actions.shift() may return nil:\n${strictSwift}`);
	assert.match(strictSwift, /-> AsyncAction\? in .*item = self\.actions\.shift\(\); return item\b/, `expected optional AsyncAction? return in strict loop:\n${strictSwift}`);
});

test('Swift Array.isArray narrowing on untyped receiver uses jsArrayFrom instead of invariant as! JSArray<Any?>', () => {
	const swift = swiftOf(`
		export function countItems(input: unknown): number {
			if (Array.isArray(input) && input.length > 0) {
				return input.length;
			}
			return 0;
		}
	`);
	assert.doesNotMatch(swift, /as!\s*JSArray<Any\?>/, `must not force-cast invariant JSArray<Any?>:\n${swift}`);
	assert.match(swift, /jsArrayFrom\(input, as: JSArray<Any\?>\.self, \{ \$0 \}\)\.length/, `expected jsArrayFrom live view for narrowed untyped array:\n${swift}`);
});

test('Swift unannotated Objective-C String! IUO property coalesces nil instead of trapping', () => {
	const mod = 'MockImagePickerPod';
	const dts = '/app/mock-imagepicker.d.ts';
	const file = '/app/picker.ts';
	const dtsSrc = `
		declare class MockPickerController {
			prompt: string;
		}
	`;
	const src = `
		export function configure(picker: MockPickerController, options: any): void {
			picker.prompt = options.prompt || picker.prompt;
		}
	`;
	const options: ts.CompilerOptions = {
		target: ts.ScriptTarget.ES2022,
		module: ts.ModuleKind.ESNext,
		strict: false,
		noEmit: true,
	};
	nativeTables.set(mod, {
		module: mod,
		sdk: 'test',
		classes: {
			MockPickerController: {
				swift: 'MockPickerController',
				kind: 'class',
				module: mod,
				instance: {
					prompt: { kind: 'property', swift: 'prompt', type: 'String!', readonly: false },
				},
				static: {},
				constructors: {},
				inits: {},
			},
		},
		enums: {},
		functions: {},
		constants: {},
		structs: {},
	});
	registerDeclarationModule(dts, mod);
	try {
		const host = ts.createCompilerHost(options);
		const readLib = host.getSourceFile.bind(host);
		host.getSourceFile = (name, version) =>
			name === file ? ts.createSourceFile(name, src, version, true)
			: name === dts ? ts.createSourceFile(name, dtsSrc, version, true)
			: readLib(name, version);
		host.fileExists = (name) => name === file || name === dts || ts.sys.fileExists(name);
		const program = ts.createProgram([file, dts], options, host);
		const sf = program.getSourceFile(file)!;
		const swift = new SwiftTranslator(program.getTypeChecker(), new Map(), [sf], { lenient: true }).module(sf).code;
		assert.match(swift, /\(jsUnwrap\(picker, "prompt"\)\.prompt \?\? ""\)|\(picker\.prompt \?\? ""\)/, `expected String! IUO property to coalesce nil with ?? "":\n${swift}`);
	} finally {
		nativeTables.delete(mod);
	}
});

test('Roadmap #1: unified Swift emitted-shape tracking covers vars, self-referencing closures, lenient properties, and marks across modes', () => {
	const file = '/app/shape.ts';
	const src = `
		export class Bus {
			onDone: ((v: string) => void) = (v: string) => { console.log(v); };
			fire(x: string) {
				this.onDone?.(x);
			}
		}
		export function selfRef(emitter: any) {
			const cb = (args: any) => {
				emitter.off('evt', cb);
			};
			emitter.on('evt', cb);
		}
		export function nullishBox(flag: boolean, sink: (v: any) => void) {
			let slot: string | null | undefined = flag ? null : undefined;
			if (slot === null) sink('was-null');
			sink(slot);
			return slot;
		}
	`;
	const compile = (strict: boolean, opts?: { lenient?: boolean }) => {
		const options: ts.CompilerOptions = { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ESNext, strict, noEmit: true };
		const host = ts.createCompilerHost(options);
		const readLib = host.getSourceFile.bind(host);
		host.getSourceFile = (name, version) => (name === file ? ts.createSourceFile(name, src, version, true) : readLib(name, version));
		const program = ts.createProgram([file], options, host);
		const sf = program.getSourceFile(file)!;
		const tr = new SwiftTranslator(program.getTypeChecker(), new Map(), [sf], opts);
		return { code: tr.module(sf).code, tr };
	};

	// Strict mode: non-optional Bus.onDone is present (plain call, no ?.), self-referencing cb is IUO -> scriptOrNil, nullish slot preserves .jsAny.
	const strictRes = compile(true);
	assert.match(strictRes.code, /self\.onDone\(x\)/, `strict non-optional function property should call directly:\n${strictRes.code}`);
	assert.match(strictRes.code, /scriptOrNil\("cb", 1, cb\)/, `strict self-referencing IUO closure should use scriptOrNil:\n${strictRes.code}`);
	assert.match(strictRes.code, /slot\.jsAny/, `JSNullish variable passed to Any? must use .jsAny:\n${strictRes.code}`);

	// Lenient/plugin mode: Bus.onDone is emitted optional -> optional call onDone?(x), self-referencing cb is optional -> scriptOrNil.
	const lenientRes = compile(false, { lenient: true });
	assert.match(lenientRes.code, /onDone\?\(x\)/, `lenient optional function property must use optional call:\n${lenientRes.code}`);
	assert.match(lenientRes.code, /scriptOrNil\("cb", 1,/, `lenient self-referencing optional closure must use scriptOrNil:\n${lenientRes.code}`);

	// Marks shape propagation: memberOf('?.'), elementOf, helper('jsUnwrap'), tried, parens.
	const m = strictRes.tr.marks;
	const el = m.elementOf('xs', 0);
	assert.equal(m.shapeOf(el)?.presence, 'optional');
	const mem = m.memberOf('a', '?.', 'b');
	assert.equal(m.shapeOf(mem)?.presence, 'optional');
	const unw = m.helper('jsUnwrap', 'x', ', "k"');
	assert.equal(m.shapeOf(unw)?.presence, 'present');
	const tried = m.tryCode(unw);
	assert.equal(m.shapeOf(tried)?.presence, 'present');
	const paren = m.parens(mem);
	assert.equal(m.shapeOf(paren)?.presence, 'optional');
});
