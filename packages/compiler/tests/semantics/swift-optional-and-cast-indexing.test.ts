import { test } from 'node:test';
import assert from 'node:assert/strict';
import ts from 'typescript';
import { Translator as SwiftTranslator } from '../../src/swift/translator.ts';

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
