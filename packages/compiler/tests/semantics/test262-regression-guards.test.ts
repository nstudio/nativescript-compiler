import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import ts from 'typescript';
import { Translator as KotlinTranslator } from '../../src/kotlin/translator.ts';
import { Translator as SwiftTranslator } from '../../src/swift/translator.ts';
import { mergePodsXcconfig } from '../../src/targets/ios/resources.ts';

function compileMulti(files: Record<string, string>, strict = false) {
	const paths = Object.keys(files);
	const options: ts.CompilerOptions = {
		target: ts.ScriptTarget.ES2022,
		module: ts.ModuleKind.ESNext,
		strict,
		noEmit: true,
	};
	const host = ts.createCompilerHost(options);
	const readLib = host.getSourceFile.bind(host);
	host.getSourceFile = (name, version) => (Object.hasOwn(files, name) ? ts.createSourceFile(name, files[name], version, true) : readLib(name, version));
	const program = ts.createProgram(paths, options, host);
	const sfs = paths.map((p) => program.getSourceFile(p)!);
	return { checker: program.getTypeChecker(), sfs };
}

test('prototypeMethodList decodes escaped Unicode identifier method names on Kotlin and Swift', () => {
	const src = `
		export class C {
			bre\\u0061k() { return 42; }
			\\u0063onst() { return 7; }
		}
		export const proto = C.prototype;
	`;
	const { checker, sfs } = compileMulti({ '/app/escaped.ts': src });
	const ktMod = new KotlinTranslator(checker, new Map(), sfs).module(sfs[0]);
	const kt = `${ktMod.code}\n${ktMod.init.join('\n')}`;
	assert.doesNotMatch(kt, /bre_u0061k|_u0063onst|bre\\\\u0061k/, `Kotlin emitted raw Unicode escape in prototype method registration:\n${kt}`);
	assert.match(kt, /defineProperty\("break"/, `Kotlin must register decoded "break" prototype key:\n${kt}`);
	assert.match(kt, /defineProperty\("const"/, `Kotlin must register decoded "const" prototype key:\n${kt}`);

	const swMod = new SwiftTranslator(checker, new Map(), sfs).module(sfs[0]);
	const sw = `${swMod.code}\n${swMod.init.join('\n')}`;
	assert.doesNotMatch(sw, /bre_u0061k|_u0063onst|bre\\\\u0061k/, `Swift emitted raw Unicode escape in prototype method registration:\n${sw}`);
	assert.match(sw, /defineProperty\("break"/, `Swift must register decoded "break" prototype key:\n${sw}`);
	assert.match(sw, /defineProperty\("const"/, `Swift must register decoded "const" prototype key:\n${sw}`);
});

test('Kotlin topNames disambiguates block-scoped hoisted classes colliding with top-level classes across modules', () => {
	const { checker, sfs } = compileMulti({
		'/app/modA.ts': `
			export class C {
				static m() { return 1; }
			}
		`,
		'/app/modB.ts': `
			export let ok = false;
			try {
				class C {
					static x = 2;
				}
				ok = C.x === 2;
			} catch {}
		`,
	});
	const translator = new KotlinTranslator(checker, new Map(), sfs);
	const codeA = translator.module(sfs[0]).code;
	const codeB = translator.module(sfs[1]).code;
	const declA = /class (C\w*)\b/.exec(codeA)?.[1];
	const declB = /class (C\w*)\b/.exec(codeB)?.[1];
	assert.ok(declA && declB, `expected both modules to emit a class C declaration:\nA:\n${codeA}\nB:\n${codeB}`);
	assert.notEqual(declA, declB, `block-scoped hoisted class C must be disambiguated from top-level class C (${declA} vs ${declB})`);
});

test('renamedTypeOf ignores object-rest binding symbols when top-level variable names collide across modules', () => {
	const { checker, sfs } = compileMulti({
		'/app/a.ts': `
			export let { ...x } = { get v() { return 1; } };
		`,
		'/app/b.ts': `
			export let { ...x } = { get v() { return 2; } };
		`,
	});
	const translator = new KotlinTranslator(checker, new Map(), sfs);
	const codeB = translator.module(sfs[1]).code;
	assert.doesNotMatch(codeB, /lateinit var (x__\w+):\s*\1\b/, `object-rest variable must not use its own renamed binding name as its type:\n${codeB}`);
	assert.match(codeB, /lateinit var x__\w+:\s*Object_v\b/, `object-rest variable should be typed as its anonymous shape:\n${codeB}`);
});

test('Kotlin Array.includes/indexOf does not coerce mismatched string argument into number element type', () => {
	const { checker, sfs } = compileMulti({
		'/app/includes.ts': `
			export const sample = [42, 0, 1, NaN];
			export const hit = sample.includes("42" as any);
			export const raw = (sample as any[]).includes("42");
		`,
	});
	const kt = new KotlinTranslator(checker, new Map(), sfs).module(sfs[0]).code;
	assert.doesNotMatch(kt, /jsAssertedNumberOrNull\("42"\)/, `Array.includes must not coerce string searchElement to Double?:\n${kt}`);
});

test('DataView byteLength preserves null -> 0 while keeping undefined optional on both backends', () => {
	const src = `
		export function make(ab: ArrayBuffer) {
			const a = new DataView(ab, 0, null as any);
			const b = new DataView(ab, 0, undefined);
			return a.byteLength + b.byteLength;
		}
	`;
	const { checker, sfs } = compileMulti({ '/app/dv.ts': src });
	const kt = new KotlinTranslator(checker, new Map(), sfs).module(sfs[0]).code;
	assert.match(kt, /JSDataView\(ab, 0\.0, 0\.0\)/, `Kotlin DataView(ab, 0, null) must pass 0.0:\n${kt}`);
	assert.doesNotMatch(kt, /\(null\?\.let \{ jsToNumber/, `Kotlin must not collapse literal null to Kotlin null in DataView:\n${kt}`);

	const sw = new SwiftTranslator(checker, new Map(), sfs).module(sfs[0]).code;
	assert.match(sw, /JSDataView\(buffer: ab, 0, 0\)/, `Swift DataView(ab, 0, null) must pass 0:\n${sw}`);
});

test('Swift qualifies shadowed module-level vars inside param and catch-param initializers and lowers top-level arrow this to nil', () => {
	const src = `
		var x = 'outside';
		export let p1: any;
		export let p2: any;
		((_ = (p1 = () => x)) => {
			const x = 'inside';
			return x;
		})();
		try {
			throw [];
		} catch ([_ = (p2 = () => x)]) {
			let x = 'inside';
			void x;
		}
		export let topThis: any;
		[1].forEach(() => {
			topThis = this;
		});
	`;
	const { checker, sfs } = compileMulti({ '/app/swift_scope.ts': src });
	const tr = new SwiftTranslator(checker, new Map(), sfs, { appModule: 'Main' });
	const mod = tr.module(sfs[0]);
	const sw = `${mod.code}\n${mod.init.join('\n')}`;
	const mainXMatches = sw.match(/\bMain\.x\b/g) ?? [];
	assert.equal(mainXMatches.length, 2, `expected Main.x qualification in both param and catch-param closures:\n${sw}`);
	assert.doesNotMatch(sw, /\bjsUndefined\(self\)|\bself\b/, `module top-level arrow 'this' must emit nil, not self:\n${sw}`);
});

test('Kotlin typedFunctionValue wraps Pair/Triple array-binding params but preserves raw JSArray for nested patterns', () => {
	const src = `
		export let tripleFn: any;
		tripleFn = async function* ([x, y, z]: [any, any, any]) {
			yield [x, y, z];
		};
		export let nestedFn: any;
		nestedFn = async function* ([[x]]: any) {
			yield x;
		};
	`;
	const { checker, sfs } = compileMulti({ '/app/dstr_fn.ts': src });
	const mod = new KotlinTranslator(checker, new Map(), sfs).module(sfs[0]);
	const kt = `${mod.code}\n${mod.init.join('\n')}`;
	const tripleInit = kt.slice(kt.indexOf('tripleFn ='), kt.indexOf('nestedFn ='));
	const nestedInit = kt.slice(kt.indexOf('nestedFn ='));
	assert.match(tripleInit, /(?:jsAdapt1|jsFunction\("tripleFn", 1\))[\s\S]*Triple\(/, `Pair/Triple array-binding param should adapt JSArray to Triple:\n${tripleInit}`);
	assert.doesNotMatch(nestedInit, /jsArrayFrom\(__u0\)/, `nested array-binding param must not coerce null elements via jsArrayFrom:\n${nestedInit}`);
});

test('enumMemberConstant resolves modular declare-var typeof-import enums and Swift/Kotlin support computed enum initializers', () => {
	const { checker, sfs } = compileMulti({
		'/app/native-mod.d.ts': `
			declare module "ns:native/ios/UIKit" {
				export const enum UIScrollViewContentInsetAdjustmentBehavior {
					Automatic = 0,
					ScrollableAxes = 1,
					Never = 2,
					Always = 3,
				}
			}
		`,
		'/app/global-shim.d.ts': `
			declare var UIScrollViewContentInsetAdjustmentBehavior: typeof import("ns:native/ios/UIKit").UIScrollViewContentInsetAdjustmentBehavior;
		`,
		'/app/enums.ts': `
			export enum ContentInsetAdjustmentBehavior {
				Automatic = UIScrollViewContentInsetAdjustmentBehavior.Automatic,
				Always = UIScrollViewContentInsetAdjustmentBehavior.Always,
			}
			function getBase() { return 10; }
			export enum Computed {
				Next = getBase() + 1,
				Label = 'ok' + String(getBase()),
			}
		`,
	});
	const enumSf = sfs.find((f) => f.fileName === '/app/enums.ts')!;
	const sw = new SwiftTranslator(checker, new Map(), sfs).module(enumSf).code;
	assert.match(sw, /static let Automatic: Double = 0/, `Swift should resolve modular enum constant Automatic = 0:\n${sw}`);
	assert.match(sw, /static let Always: Double = 3/, `Swift should resolve modular enum constant Always = 3:\n${sw}`);
	assert.match(sw, /static let Next: Double =/, `Swift should emit computed numeric enum member:\n${sw}`);
	assert.match(sw, /static let Label: String =/, `Swift should emit computed string enum member:\n${sw}`);

	const kt = new KotlinTranslator(checker, new Map(), sfs).module(enumSf).code;
	assert.match(kt, /const val Automatic: Double = 0\.0/, `Kotlin should resolve modular enum constant Automatic = 0.0:\n${kt}`);
	assert.match(kt, /const val Always: Double = 3\.0/, `Kotlin should resolve modular enum constant Always = 3.0:\n${kt}`);
	assert.match(kt, /val Next: Double =/, `Kotlin should emit computed numeric enum member:\n${kt}`);
});

test('Swift array destructuring with default initializer flattens Any? element to avoid Any?? skipping defaults', () => {
	const { checker, sfs } = compileMulti({
		'/app/dstr_default.ts': `
			export function take(x: any[]) {
				const [b = 23] = x;
				return b;
			}
		`,
	});
	const sw = new SwiftTranslator(checker, new Map(), sfs).module(sfs[0]).code;
	assert.match(sw, /jsFlat\([^)]*\.element\(0\)/, `Swift array destructuring with default must flatten element via jsFlat:\n${sw}`);
});

test('Swift Object.keys/values/entries/hasOwn with nullish check parenthesize try on RHS of &&', () => {
	const { checker, sfs } = compileMulti({
		'/app/obj_keys_and.ts': `
			export function isState(state: any): boolean {
				return typeof state === 'object' && state !== null && Object.keys(state).length === 2 && Object.hasOwn(state, 'value');
			}
			export function listKeys(given: any): string[] {
				const out: string[] = [];
				for (const k of Object.keys(given)) out.push(k);
				return out;
			}
		`,
	});
	const sw = new SwiftTranslator(checker, new Map(), sfs).module(sfs[0]).code;
	assert.doesNotMatch(sw, /&&\s+try\s+/, `Swift must never emit bare 'try' to the right of '&&':\n${sw}`);
	assert.doesNotMatch(sw, /\btry\s+try\b/, `Swift must never emit duplicate 'try try':\n${sw}`);
	assert.match(sw, /&&\s+\((?:try\s+)?\{/, `Swift Object.keys on RHS of '&&' must be parenthesized:\n${sw}`);
});

test('mergePodsXcconfig propagates build.xcconfig arch overrides onto nested NSPlugin_* Pods xcconfigs', () => {
	const dir = mkdtempSync(join(tmpdir(), 'ns-xcconfig-test-'));
	try {
		writeFileSync(
			join(dir, 'build.xcconfig'),
			['DEVELOPMENT_TEAM = ABCDE12345', 'ASSETCATALOG_COMPILER_APPICON_NAME = AppIcon', 'EXCLUDED_ARCHS[sdk=iphonesimulator*] = x86_64'].join('\n') + '\n',
		);
		const appPods = join(dir, 'Pods', 'Target Support Files', 'Pods-MyApp');
		const pluginPods = join(dir, 'Pods', 'Target Support Files', 'Pods-MyApp-NSPlugin_img');
		mkdirSync(appPods, { recursive: true });
		mkdirSync(pluginPods, { recursive: true });
		for (const c of ['debug', 'release']) {
			writeFileSync(join(appPods, `Pods-MyApp.${c}.xcconfig`), 'EXCLUDED_ARCHS[sdk=iphonesimulator*] = arm64\nOTHER_LDFLAGS = $(inherited) -ObjC\n');
			writeFileSync(join(pluginPods, `Pods-MyApp-NSPlugin_img.${c}.xcconfig`), 'EXCLUDED_ARCHS[sdk=iphonesimulator*] = arm64\nOTHER_SWIFT_FLAGS = $(inherited) -D COCOAPODS\n');
		}
		mergePodsXcconfig(dir, 'MyApp', ['NSPlugin_img']);
		for (const c of ['debug', 'release']) {
			const pluginCfg = readFileSync(join(pluginPods, `Pods-MyApp-NSPlugin_img.${c}.xcconfig`), 'utf8');
			assert.match(pluginCfg, /EXCLUDED_ARCHS\[sdk=iphonesimulator\*\] = x86_64/, `nested plugin ${c} xcconfig must inherit app EXCLUDED_ARCHS:\n${pluginCfg}`);
			assert.doesNotMatch(pluginCfg, /DEVELOPMENT_TEAM|APPICON/, `nested plugin ${c} xcconfig must not inherit app-only settings:\n${pluginCfg}`);
			assert.match(pluginCfg, /OTHER_SWIFT_FLAGS = \$\(inherited\) -D COCOAPODS/, `nested plugin ${c} xcconfig must preserve Pods settings:\n${pluginCfg}`);
		}
	} finally {
		rmSync(dir, { recursive: true, force: true });
	}
});

test('lenientApp keeps non-optional object slot optional when initialized from nullable @nativescript/types 9.2 native property', { skip: process.platform !== 'darwin' ? 'requires Apple SDK tables' : false }, () => {
	const { checker, sfs } = compileMulti(
		{
			'/virtual/ns-native/ns!UIKit.d.ts': `
				declare class UIWindow {}
				declare class UIApplication {
					static readonly sharedApplication: UIApplication;
					readonly keyWindow: UIWindow | null;
				}
			`,
			'/app/key_window.ts': `
				export function hasKeyWindow(): boolean {
					const app = UIApplication.sharedApplication;
					// @ts-expect-error lenientApp suppresses strictNullChecks errors on non-strict app code
					const win: UIWindow = app.keyWindow;
					return !win;
				}
			`,
		},
		true,
	);
	const appSf = sfs.find((f) => f.fileName === '/app/key_window.ts')!;
	const sw = new SwiftTranslator(checker, new Map(), [appSf], { lenientApp: true }).module(appSf).code;
	assert.doesNotMatch(sw, /let win: UIWindow = app\.keyWindow!/, `lenientApp must not force-unwrap nullable UIKit property into non-optional local:\n${sw}`);
	assert.match(sw, /let win: UIWindow\? = app\.keyWindow\b/, `lenientApp must keep win optional:\n${sw}`);
});

test('Kotlin lowers iOS-only interop.Reference and interop.Pointer to Any? instead of unresolved InteropReference', () => {
	const { checker, sfs } = compileMulti({
		'/app/interop.d.ts': `
			declare namespace interop {
				class Reference<T> { value: T; constructor(initValue?: T); }
				class Pointer { constructor(value?: number); }
			}
		`,
		'/app/audio.ts': `
			export function initIOS() {
				const ref = new interop.Reference<string>();
				const ptr = new interop.Pointer();
				return ref.value || ptr;
			}
		`,
	});
	const sf = sfs.find((f) => f.fileName === '/app/audio.ts')!;
	const kt = new KotlinTranslator(checker, new Map(), sfs).module(sf).code;
	assert.doesNotMatch(kt, /\bInteropReference\b|\bInteropPointer\b/, `Kotlin must not emit unresolved iOS InteropReference/InteropPointer:\n${kt}`);
	assert.match(kt, /val ref: Any\?/, `Kotlin should type interop.Reference as Any?:\n${kt}`);
});

test('Swift converts JSArray<Sub?> to JSArray<Base> and avoids Optional.map on already-unwrapped JSArray<T?>!', () => {
	const { checker, sfs } = compileMulti(
		{
			'/app/cards.ts': `
				export interface ResourceCard { id: string; title: string; }
				export interface TodayCard extends ResourceCard { todayType: string; }
				export interface Msg { resources?: (ResourceCard | undefined)[]; }
				export function accept(cards: ResourceCard[]): number { return cards.length; }
				export function forwardMsg(msg: Msg): number {
					if (msg.resources && msg.resources.length) {
						return accept(msg.resources as any);
					}
					return 0;
				}
				export function forwardToday(list: (TodayCard | undefined)[]): number {
					// @ts-expect-error exercises Swift convert(JSArray<TodayCard?> -> JSArray<ResourceCard>)
					return accept(list);
				}
			`,
		},
		true,
	);
	const sw = new SwiftTranslator(checker, new Map(), sfs).module(sfs[0]).code;
	assert.doesNotMatch(sw, /!\)\.map\s*\{\s*JSArray</, `Swift must not call Optional.map on already-unwrapped JSArray!:\n${sw}`);
	assert.match(sw, /JSArray<ResourceCard>\([^)]*\.storage\.map/, `Swift should convert JSArray<TodayCard?> to JSArray<ResourceCard> via .storage.map:\n${sw}`);
});

test('Lenient closures returning a T | null call preserve nil instead of throwing jsObjectRequired', () => {
	const { checker, sfs } = compileMulti(
		{
			'/app/variation.ts': `
				export function parse(v: string): { axis: string; value: number }[] | null {
					if (v === 'normal') return null;
					return [{ axis: 'wght', value: 400 }];
				}
				export const prop: any = {
					valueConverter: (value: string) => {
						return parse(value);
					},
					shortConverter: (value: string) => parse(value),
				};
			`,
		},
		false,
	);
	const sw = new SwiftTranslator(checker, new Map(), sfs).module(sfs[0]).code;
	assert.doesNotMatch(sw, /\bjsObjectRequired\(/, `Swift lenient closure returning T | null call must not wrap in jsObjectRequired:\n${sw}`);
	assert.match(sw, /-> JSArray<[^>]+>\? in/, `Swift lenient closure returning T | null call must have optional return type:\n${sw}`);
});

test('Wave 15: class expressions record inferred runtime name, Error options use jsErrorOptions, and generator object-rest params stay untyped', () => {
	const { checker, sfs } = compileMulti({
		'/app/w15.ts': `
			export const cls = class {};
			export const withStaticName = class { static name() { return 1; } };
			export function makeErr() { return new Error('msg', { cause: undefined }); }
			export function* gen({ a, ...rest }) { return rest; }
			export function callGen() { return gen({ x: 1, a: 2 }).next(); }
		`,
	});
	const sw = new SwiftTranslator(checker, new Map(), sfs).module(sfs[0]).code;
	const kt = new KotlinTranslator(checker, new Map(), sfs).module(sfs[0]).code;
	assert.match(sw, /JSNamedClass/, `Swift anonymous class expression should conform to JSNamedClass:\n${sw}`);
	assert.match(sw, /class var jsName: String \{ "cls" \}/, `Swift anonymous class expression should carry inferred jsName:\n${sw}`);
	assert.match(kt, /JSPrototypes\.declareName\([^,]+,\s*"cls"\)/, `Kotlin anonymous class expression should declare inferred name:\n${kt}`);
	assert.match(sw, /JSError\([^)]*\)\.applyOptions\(/, `Swift new Error(..., { cause }) should call .applyOptions:\n${sw}`);
	assert.match(kt, /JSError\([^)]*\)\.also \{ it\.applyOptions\(/, `Kotlin new Error(..., { cause }) should call .applyOptions:\n${kt}`);
	assert.match(sw, /func gen\(_ __p0: Any\?\)/, `Swift generator object-rest param should be Any?:\n${sw}`);
	assert.match(kt, /fun gen\(__p0: Any\?\)/, `Kotlin generator object-rest param should be Any?:\n${kt}`);
});

test('Wave 16: heterogeneous defaulted params, inferred/symbol fn names, descriptor.get.name, inspected bind, and lazy fromIndex search', () => {
	const { checker, sfs } = compileMulti({
		'/app/w16.ts': `
			let count = 0;
			export function ref(aFalse = count += 1, aNull = count += 1) { return [aFalse, aNull]; }
			export function callRef() {
				// @ts-expect-error exercises non-strict heterogeneous defaulted param widening
				return ref(false, null);
			}
			export const arrow = () => {};
			export function inspectArrow(fn: any) { return fn; }
			export function checkArrow() { return inspectArrow(arrow); }
			export function symObj(s: symbol) { return { [s]: () => {} }; }
			export function descName(d: PropertyDescriptor) { return d.get!.name; }
			export function boundInspect() {
				function foo() {}
				const b = foo.bind({});
				return (b as any).caller;
			}
			export function emptySearch(arr: number[], fromIndex: { valueOf(): number }) {
				return arr.indexOf(0, fromIndex as any);
			}
			export function selfRefUnregister(bus: any) {
				const cb = (args: any) => {
					bus.off('launch', cb);
				};
				bus.on('launch', cb);
				const optCb: ((args: any) => void) | undefined = (args: any) => {};
				bus.on('opt', optCb);
			}
		`,
	});
	const sw = new SwiftTranslator(checker, new Map(), sfs).module(sfs[0]).code;
	const swLenient = new SwiftTranslator(checker, new Map(), sfs, { lenient: true }).module(sfs[0]).code;
	const kt = new KotlinTranslator(checker, new Map(), sfs).module(sfs[0]).code;
	assert.match(sw, /func ref\(_ aFalse: Any\? = nil, _ aNull: Any\? = nil\)/, `Swift heterogeneous defaulted params should be Any?:\n${sw}`);
	assert.match(kt, /fun ref\(aFalse: Any\? = null, aNull: Any\? = null\)/, `Kotlin heterogeneous defaulted params should be Any?:\n${kt}`);
	assert.match(sw, /"arrow", 0/, `Swift declared arrow passed untyped should carry inferred name:\n${sw}`);
	assert.match(kt, /jsFunction\("arrow", 0/, `Kotlin declared arrow passed untyped should carry inferred name:\n${kt}`);
	assert.match(sw, /\.jsFunctionName/, `Swift computed symbol property arrow should use .jsFunctionName:\n${sw}`);
	assert.match(kt, /\.jsFunctionName/, `Kotlin computed symbol property arrow should use .jsFunctionName:\n${kt}`);
	assert.doesNotMatch(sw, /func descName[\s\S]*?return ""/, `Swift descriptor.get.name must not fold to "":\n${sw}`);
	assert.doesNotMatch(kt, /fun descName[\s\S]*?return ""/, `Kotlin descriptor.get.name must not fold to "":\n${kt}`);
	assert.match(sw, /jsCallMethod\([^\n]*"bind"/, `Swift inspected bind should route through jsCallMethod:\n${sw}`);
	assert.match(kt, /jsCallMethod\([^\n]*"bind"/, `Kotlin inspected bind should route through jsCallMethod:\n${kt}`);
	assert.match(sw, /jsCallMethod\([^\n]*"indexOf"/, `Swift indexOf with side-effecting fromIndex should route through jsCallMethod:\n${sw}`);
	assert.match(kt, /jsCallMethod\([^\n]*"indexOf"/, `Kotlin indexOf with side-effecting fromIndex should route through jsCallMethod:\n${kt}`);
	assert.match(swLenient, /scriptOrNil\("cb", 1,/, `Swift lenient self-referencing optional closure must use scriptOrNil:\n${swLenient}`);
	assert.match(swLenient, /scriptOrNil\("optCb", 1, optCb\)/, `Swift lenient function variable must use scriptOrNil:\n${swLenient}`);
	const strictCheck = compileMulti(
		{
			'/app/opt-fn.ts': `
				export function run(bus: any) {
					const optCb: ((args: any) => void) | undefined = (args: any) => {};
					bus.on('opt', optCb);
				}
			`,
		},
		true,
	);
	const ktStrict = new KotlinTranslator(strictCheck.checker, new Map(), strictCheck.sfs).module(strictCheck.sfs[0]).code;
	assert.doesNotMatch(ktStrict, /val __f = optCb; jsFunction\("optCb"/, `Kotlin strict nullable function variable must not capture nullable optCb directly:\n${ktStrict}`);
});
