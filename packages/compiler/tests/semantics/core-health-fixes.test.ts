import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import ts from 'typescript';
import { BUILTIN_PLUGIN_NAMES, BUILTIN_PLUGIN_PREFIX } from '../../src/program/vite-plugins.ts';
import { createProgram } from '../../src/program/program.ts';
import { PluginSources } from '../../src/plugins/source.ts';
import { androidManifest } from '../../src/targets/android/resources.ts';
import { mergePodsXcconfig } from '../../src/targets/ios/resources.ts';
import { undeclaredReadOf } from '../../src/semantics/lang.ts';
import { preflight } from '../../src/driver/preflight.ts';
import { nullishSlots } from '../../src/semantics/nullish.ts';
import { Translator as SwiftTranslator } from '../../src/swift/translator.ts';
import { Translator as KotlinTranslator } from '../../src/kotlin/translator.ts';
import { ClassPath } from '../../src/kotlin/native/classfiles.ts';
import { AndroidNativeAPI } from '../../src/kotlin/native/api.ts';
import { CoreKotlin } from '../../src/kotlin/core-api.ts';
import { kitMember, type KitMember, type KitType } from '../../src/kit/kit-index.ts';

const modulesDir = join(dirname(fileURLToPath(import.meta.url)), '..', 'node_modules');
const skip = !existsSync(join(modulesDir, '@nativescript/types-ios')) ? 'needs the suite modules (npm ci --prefix tests)' : false;

const write = (file: string, text: string) => {
	mkdirSync(dirname(file), { recursive: true });
	writeFileSync(file, text);
};

test('vite-plugins skips framework bundler plugins while keeping app plugins', () => {
	const skipped = (name: string) => BUILTIN_PLUGIN_PREFIX.test(name) || BUILTIN_PLUGIN_NAMES.has(name);
	for (const name of ['octane', '@octanejs/vite-plugin', 'vite-plugin-svelte', 'vite-plugin-svelte:config', '@sveltejs/vite-plugin-svelte', '@vitejs/plugin-vue', 'solid']) {
		assert.equal(skipped(name), true, `${name} should be skipped`);
	}
	for (const name of ['my-app-markdown-loader', 'custom-virtual-docs']) {
		assert.equal(skipped(name), false, `${name} should not be skipped`);
	}
});

test('androidManifest raises minSdkVersion below kit minimum and keeps higher values', () => {
	const root = realpathSync(mkdtempSync(join(tmpdir(), 'ns-android-minsdk-')));
	try {
		const manifest = join(root, 'App_Resources', 'Android', 'src', 'main', 'AndroidManifest.xml');
		write(manifest, '<manifest package="__PACKAGE__"><uses-sdk android:minSdkVersion="21" android:targetSdkVersion="36"/><application><activity android:name="com.tns.NativeScriptActivity"/></application></manifest>');
		const logs: string[] = [];
		const raised = androidManifest({ app: root, applicationId: 'org.example.app', activity: 'com.tns.NativeScriptActivity', minSdk: 24, say: (m) => logs.push(m) });
		assert.ok(raised?.includes('android:minSdkVersion="24"'));
		assert.equal(logs.length, 1);
		assert.match(logs[0], /minSdkVersion 21 raised to 24/);

		write(manifest, '<manifest package="__PACKAGE__"><uses-sdk android:minSdkVersion="26" android:targetSdkVersion="36"/><application><activity android:name="com.tns.NativeScriptActivity"/></application></manifest>');
		const keptLogs: string[] = [];
		const kept = androidManifest({ app: root, applicationId: 'org.example.app', activity: 'com.tns.NativeScriptActivity', minSdk: 24, say: (m) => keptLogs.push(m) });
		assert.ok(kept?.includes('android:minSdkVersion="26"'));
		assert.equal(keptLogs.length, 0);
	} finally {
		rmSync(root, { recursive: true, force: true });
	}
});

test('type-only import before value import of an acquired plugin shares one nominal class', { skip }, () => {
	const root = realpathSync(mkdtempSync(join(tmpdir(), 'ns-typeonly-plugin-')));
	try {
		const pluginRepo = join(root, 'plugin-repo');
		write(join(pluginRepo, 'package.json'), JSON.stringify({ name: 'fake-plugin', version: '1.0.0' }));
		write(join(pluginRepo, 'index.ios.ts'), 'export class Manager { private secret = 1; run(): number { return this.secret; } }\n');

		const app = join(root, 'app');
		mkdirSync(join(app, 'node_modules'), { recursive: true });
		symlinkSync(join(modulesDir, '@nativescript'), join(app, 'node_modules', '@nativescript'), 'dir');
		const installed = join(app, 'node_modules', 'fake-plugin');
		write(join(installed, 'package.json'), JSON.stringify({ name: 'fake-plugin', version: '1.0.0', main: 'index.js', types: 'index.d.ts', nativescript: { platforms: { ios: '8.0.0' } } }));
		write(join(installed, 'index.ios.js'), 'export class Manager { constructor() { this.secret = 1; } run() { return this.secret; } }\n');
		write(join(installed, 'index.d.ts'), 'export declare class Manager { private secret; run(): number; }\n');
		write(join(app, 'package.json'), JSON.stringify({ name: 'demo', dependencies: { 'fake-plugin': '1.0.0' } }));

		// File A (resolved first!) uses `import type`; File B uses value `import` which acquires the plugin source.
		const aFile = join(app, 'src', 'a-state.ts');
		const bFile = join(app, 'src', 'b-use.ts');
		write(aFile, "import type { Manager } from 'fake-plugin';\nexport const holder: { current: Manager | null } = { current: null };\n");
		write(bFile, "import { Manager } from 'fake-plugin';\nimport { holder } from './a-state';\nexport function use(): boolean { const m = new Manager(); holder.current = m; return holder.current === m; }\n");

		const plugins = new PluginSources({ app, platform: 'ios', overrides: { 'fake-plugin': pluginRepo } });
		const { program } = createProgram([aFile, bFile], new Map(), 'ios', join(app, 'node_modules'), plugins);
		const diags = ts.getPreEmitDiagnostics(program).filter((d) => d.file && (d.file.fileName === aFile || d.file.fileName === bFile));
		assert.deepEqual(
			diags.map((d) => ts.flattenDiagnosticMessageText(d.messageText, '\n')),
			[],
		);
	} finally {
		rmSync(root, { recursive: true, force: true });
	}
});

test('undeclaredReadOf treats a union member declared on a subclass branch as dynamic expando read', () => {
	const root = realpathSync(mkdtempSync(join(tmpdir(), 'ns-union-read-')));
	try {
		const f = join(root, 'index.ts');
		write(
			f,
			`class Base { x = 1; }
class Sub extends Base { tryCancel(): void {} }
declare function getRoot(): Sub | Base;
export function run() {
  const r = getRoot();
  (r as Sub | Base)?.tryCancel?.();
}
`,
		);
		const program = ts.createProgram([f], { strict: false, target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ESNext });
		const checker = program.getTypeChecker();
		const sf = program.getSourceFile(f)!;
		let found: ts.PropertyAccessExpression | undefined;
		const visit = (n: ts.Node) => {
			if (ts.isPropertyAccessExpression(n) && n.name.text === 'tryCancel') found = n;
			ts.forEachChild(n, visit);
		};
		visit(sf);
		assert.ok(found);
		assert.equal(undeclaredReadOf(found, checker), true);
	} finally {
		rmSync(root, { recursive: true, force: true });
	}
});

test('preflight does not flag interface extends Function as function-constructor', () => {
	const root = realpathSync(mkdtempSync(join(tmpdir(), 'ns-preflight-iface-')));
	try {
		const f = join(root, 'index.ts');
		write(
			f,
			`export interface ServiceCtor extends Function {
	id: string;
}
export function describe(c: ServiceCtor): string {
	return c.id;
}
`,
		);
		const program = ts.createProgram([f], { strict: true, target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ESNext });
		const findings = preflight(program.getTypeChecker(), [program.getSourceFile(f)!]);
		assert.deepEqual(findings, []);
	} finally {
		rmSync(root, { recursive: true, force: true });
	}
});

test('nullishSlots allows interface method forwarding T | null | undefined to a non-observing callee', () => {
	const root = realpathSync(mkdtempSync(join(tmpdir(), 'ns-nullish-fwd-')));
	try {
		const f = join(root, 'index.ts');
		write(
			f,
			`interface PipeTransform {
	transform(value: any, ...args: any[]): any;
}
export function checkProduct(p: { title?: string } | null | undefined): boolean {
	if (!p) return false;
	return !!p.title;
}
export function observesNull(p: { title?: string } | null | undefined): boolean {
	return p === null;
}
export function hasDefault(p: { title?: string } | null | undefined = { title: 'x' }): boolean {
	return !!p;
}
export class GoodPipe implements PipeTransform {
	transform(p: { title?: string } | null | undefined): boolean {
		return checkProduct(p);
	}
}
export class ObservingPipe implements PipeTransform {
	transform(p: { title?: string } | null | undefined): boolean {
		return observesNull(p);
	}
}
export class DefaultingPipe implements PipeTransform {
	transform(p: { title?: string } | null | undefined): boolean {
		return hasDefault(p);
	}
}
`,
		);
		const program = ts.createProgram([f], { strict: true, target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ESNext });
		const sf = program.getSourceFile(f)!;
		const { refused } = nullishSlots(program.getTypeChecker(), [sf], () => false);
		const refusedClasses = refused.map(([n]) => {
			let cur: ts.Node | undefined = n;
			while (cur && !ts.isClassDeclaration(cur)) cur = cur.parent;
			return cur?.name?.text;
		});
		assert.ok(!refusedClasses.includes('GoodPipe'), `GoodPipe should not be refused, got ${refusedClasses}`);
		assert.ok(refusedClasses.includes('ObservingPipe'), 'ObservingPipe must still be refused');
		assert.ok(refusedClasses.includes('DefaultingPipe'), 'DefaultingPipe must still be refused');
	} finally {
		rmSync(root, { recursive: true, force: true });
	}
});

test('Swift optional call on protocol optional MethodSignature guards via jsIsNullish and returns Optional', () => {
	const root = realpathSync(mkdtempSync(join(tmpdir(), 'ns-swift-opt-proto-')));
	try {
		const f = join(root, 'index.ts');
		write(
			f,
			`export interface PostMediaSource {
	postImageUrl(post: any): string;
	postPresets?(post: any): { id: string }[];
}
export class Hub implements PostMediaSource {
	postImageUrl(post: any): string { return ''; }
}
export function firstPreset(post: any, media: PostMediaSource): { id: string } | null {
	return media.postPresets?.(post)?.[0] || null;
}
`,
		);
		const program = ts.createProgram([f], { strict: true, target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ESNext });
		const sf = program.getSourceFile(f)!;
		const t = new SwiftTranslator(program.getTypeChecker(), new Map(), [sf]);
		const out = t.module(sf).code;
		assert.ok(out.includes('jsIsNullish(') && out.includes('[jsKey: "postPresets"]'), `expected jsIsNullish guard on protocol optional method:\n${out}`);
		assert.ok(!out.includes('.postPresets?('), `must not emit Swift optional chaining on non-optional protocol method:\n${out}`);
	} finally {
		rmSync(root, { recursive: true, force: true });
	}
});

test('Kotlin topNames renames top-level variable shadowing a Java root package on the classpath', () => {
	const root = realpathSync(mkdtempSync(join(tmpdir(), 'ns-kotlin-pkg-root-')));
	try {
		const f = join(root, 'pl_index.ts');
		write(f, `export const pl = { code: 'pl' };\nexport function usePl() { return pl.code; }\n`);
		const program = ts.createProgram([f], { strict: true, target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ESNext });
		const sf = program.getSourceFile(f)!;
		const cp = new ClassPath([], new Map([['pl.droidsonroids.gif:android-gif-drawable', '1.2.21']]));
		assert.ok(cp.packageRoots().has('pl'));
		const t = new KotlinTranslator(program.getTypeChecker(), new Map(), [sf]);
		(t as unknown as { native: AndroidNativeAPI }).native = new AndroidNativeAPI(t, cp);
		const out = t.module(sf).code;
		assert.ok(!/\b(?:val|var) pl:/.test(out), `top-level pl must be renamed away from Java root package 'pl':\n${out}`);
		assert.ok(/\b(?:val|var) pl__pl_index:/.test(out), `expected module-suffixed rename pl__pl_index:\n${out}`);
	} finally {
		rmSync(root, { recursive: true, force: true });
	}
});

test('Kotlin (global as any).<javaPkg> emits JSJavaPackage when package root is on classpath', () => {
	const root = realpathSync(mkdtempSync(join(tmpdir(), 'ns-kotlin-global-pkg-')));
	try {
		const dts = join(root, 'global.d.ts');
		const f = join(root, 'index.ts');
		write(dts, `declare const global: any;\n`);
		write(f, `export function check(x: any): boolean { return x instanceof (global as any).okhttp3.OkHttpClient; }\n`);
		const program = ts.createProgram([dts, f], { strict: true, target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ESNext });
		const sf = program.getSourceFile(f)!;
		const cp = new ClassPath([], new Map([['okhttp3:okhttp', '4.12.0']]));
		assert.ok(cp.packageRoots().has('okhttp3'));
		const t = new KotlinTranslator(program.getTypeChecker(), new Map(), [sf]);
		(t as unknown as { native: AndroidNativeAPI }).native = new AndroidNativeAPI(t, cp);
		const out = t.module(sf).code;
		assert.ok(out.includes('JSJavaPackage("okhttp3")'), `expected JSJavaPackage("okhttp3") for (global as any).okhttp3:\n${out}`);
	} finally {
		rmSync(root, { recursive: true, force: true });
	}
});

test('super[prop.setNative](v) uses jsSuperGet + jsCallValue on Swift and passes this on Kotlin', () => {
	const root = realpathSync(mkdtempSync(join(tmpdir(), 'ns-super-sym-')));
	try {
		const f = join(root, 'index.ts');
		write(
			f,
			`export const sym: unique symbol = Symbol('setNative');
export const prop = { setNative: sym };
export class Base {
	tag = 'base';
	[prop.setNative](v: number) { return this.tag + v; }
}
export class Sub extends Base {
	[prop.setNative](v: number) {
		return super[prop.setNative]?.(v);
	}
	direct(v: number) {
		return super[prop.setNative](v);
	}
}
export function runSub(s: Sub) {
	return s.direct(1);
}
`,
		);
		const program = ts.createProgram([f], { strict: true, target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ESNext });
		const sf = program.getSourceFile(f)!;
		const kt = new KotlinTranslator(program.getTypeChecker(), new Map(), [sf]);
		const ktOut = kt.module(sf).code;
		assert.ok(ktOut.includes('jsCallValue(super.jsGet(') && ktOut.includes(', this, true'), `expected Kotlin super[sym]?.() to pass this via jsCallValue:\n${ktOut}`);
		const sw = new SwiftTranslator(program.getTypeChecker(), new Map(), [sf], { pluginFiles: new Set([sf.fileName]) });
		const swOut = sw.module(sf).code;
		assert.ok(swOut.includes('jsSuperGet(super.jsSymbolMethod(') && swOut.includes('optional: false,'), `expected Swift super[sym]() to resolve through jsSuperGet + jsCallValue:\n${swOut}`);
	} finally {
		rmSync(root, { recursive: true, force: true });
	}
});

test('Kotlin assignment to subclass getter typed any overriding base callback field adapts lambda arity', () => {
	const root = realpathSync(mkdtempSync(join(tmpdir(), 'ns-kt-override-cb-')));
	try {
		const f = join(root, 'index.ts');
		write(
			f,
			`export class BaseView {
	completionBlock: (finished: boolean) => void;
}
export class AndroidView extends BaseView {
	_cb: any;
	get completionBlock(): any { return this._cb; }
	set completionBlock(v: any) { this._cb = v; }
}
export function wire(v: AndroidView, done: () => void) {
	v.completionBlock = () => { done(); };
}
`,
		);
		const program = ts.createProgram([f], { strict: false, target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ESNext });
		const sf = program.getSourceFile(f)!;
		const kt = new KotlinTranslator(program.getTypeChecker(), new Map(), [sf], { pluginFiles: new Set([sf.fileName]) });
		const ktOut = kt.module(sf).code;
		assert.ok(ktOut.includes('__u0: Boolean') || ktOut.includes('_: Boolean'), `expected 1-arg Boolean callback adaptation for AndroidView.completionBlock:\n${ktOut}`);
		const sw = new SwiftTranslator(program.getTypeChecker(), new Map(), [sf], { pluginFiles: new Set([sf.fileName]) });
		const swOut = sw.module(sf).code;
		assert.ok(swOut.includes('FunctionCell_Bool_to_Void.adapting(') || swOut.includes('{ (_: Bool)'), `expected 1-arg Bool callback adaptation for Swift AndroidView.completionBlock:\n${swOut}`);
	} finally {
		rmSync(root, { recursive: true, force: true });
	}
});

test('Kotlin Animation.play() drops padded .d.ts optional arg and View.showModal(v) pads missing nullable kit arg', { skip }, () => {
	const root = realpathSync(mkdtempSync(join(tmpdir(), 'ns-kt-anim-play-')));
	try {
		const app = join(root, 'app');
		mkdirSync(join(app, 'node_modules'), { recursive: true });
		symlinkSync(join(modulesDir, '@nativescript'), join(app, 'node_modules', '@nativescript'), 'dir');
		const f = join(app, 'src', 'index.ts');
		write(
			f,
			`import { Animation, View } from '@nativescript/core';
export function go(a: Animation, v: View, modal: View) {
	v.showModal(modal as any);
	return a.play();
}
`,
		);
		const { program } = createProgram([f], new Map(), 'android', join(app, 'node_modules'));
		const sf = program.getSourceFile(f)!;
		const kt = new KotlinTranslator(program.getTypeChecker(), new Map(), [sf], {
			core: (t) => {
				const c = new CoreKotlin(t);
				const animMembers = new Map([['play', [{ kind: 'func' as const, params: '', type: 'JSPromise<Unit>?', static: false }]]]);
				(c as unknown as { index: Map<string, unknown> }).index.set('Animation', { name: 'Animation', members: animMembers });
				const viewMembers = new Map([['showModal', [{ kind: 'func' as const, params: 'moduleOrView: Any?, modalOptions: Any?', type: 'View?', static: false }]]]);
				(c as unknown as { index: Map<string, unknown> }).index.set('View', { name: 'View', members: viewMembers });
				return c;
			},
		});
		const ktOut = kt.module(sf).code;
		assert.ok(ktOut.includes('.play()'), `expected Animation.play() with 0 args:\n${ktOut}`);
		assert.ok(!ktOut.includes('.play(null)'), `must not pad Animation.play() with null:\n${ktOut}`);
		assert.ok(ktOut.includes('.showModal(modal, null)'), `expected View.showModal(modal) to pad missing trailing nullable param:\n${ktOut}`);
	} finally {
		rmSync(root, { recursive: true, force: true });
	}
});

test('capitalized Boolean/Number/String wrapper interfaces map to primitive Swift and Kotlin types', () => {
	const root = realpathSync(mkdtempSync(join(tmpdir(), 'ns-prim-wrappers-')));
	try {
		const f = join(root, 'index.ts');
		write(f, `export function cfg(flag: Boolean = false, n: Number = 1, s: String = 'ok'): Boolean { return flag || n === 1 || s === 'ok'; }\n`);
		const program = ts.createProgram([f], { strict: false, target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ESNext });
		const sf = program.getSourceFile(f)!;
		const swOut = new SwiftTranslator(program.getTypeChecker(), new Map(), [sf]).module(sf).code;
		assert.ok(!/\bBoolean\b|\bNumber\b/.test(swOut), `Swift must map Boolean/Number wrappers to Bool/Double:\n${swOut}`);
		assert.ok(swOut.includes(': Bool') && swOut.includes(': Double'), `expected Bool and Double in Swift output:\n${swOut}`);
		const ktOut = new KotlinTranslator(program.getTypeChecker(), new Map(), [sf]).module(sf).code;
		assert.ok(!/\bNumber\b/.test(ktOut), `Kotlin must map Number wrapper to Double:\n${ktOut}`);
		assert.ok(ktOut.includes(': Boolean') && ktOut.includes(': Double'), `expected Boolean and Double in Kotlin output:\n${ktOut}`);
	} finally {
		rmSync(root, { recursive: true, force: true });
	}
});

test('Swift namespace object boxes exported enums via .jsEnumObject and respects lenient plugin exports', () => {
	const root = realpathSync(mkdtempSync(join(tmpdir(), 'ns-sw-ns-enum-')));
	try {
		const plugin = join(root, 'plugin.ts');
		const app = join(root, 'app.ts');
		write(plugin, `export enum Codes { OK = 0, FAIL = 1 }\nexport function makeDate(): Date { return new Date(); }\n`);
		write(app, `import * as p from './plugin';\nexport const ns: any = p;\n`);
		const program = ts.createProgram([app, plugin], { strict: true, target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ESNext });
		const appSf = program.getSourceFile(app)!;
		const pluginSf = program.getSourceFile(plugin)!;
		const tr = new SwiftTranslator(program.getTypeChecker(), new Map(), [pluginSf, appSf], { pluginFiles: new Set([pluginSf.fileName]), lenientFiles: new Set([pluginSf.fileName]) });
		tr.module(pluginSf);
		const appOut = tr.module(appSf).code;
		assert.ok(appOut.includes('Codes.jsEnumObject'), `expected Codes.jsEnumObject in namespace JSObject:\n${appOut}`);
		assert.ok(appOut.includes('JSDateOpt'), `expected lenient plugin export makeDate to box with JSDateOpt:\n${appOut}`);
	} finally {
		rmSync(root, { recursive: true, force: true });
	}
});

test('Swift Promise<string> 0-arg resolve(), (String?)->Void .then adapter, and Object.entries(fnRecord).map', () => {
	const root = realpathSync(mkdtempSync(join(tmpdir(), 'ns-sw-plugin-fixes-')));
	try {
		const f = join(root, 'index.ts');
		write(
			f,
			`export type Loaders = { [k: string]: () => Promise<any> };
export function init(loaders: Loaders, sink: Map<string, any>) {
	Object.entries(loaders).map(([name, fn]) => { sink.set(name, fn); });
}
export function verify(fallback: () => Promise<void>): Promise<string> {
	return new Promise<string>((resolve, reject) => {
		if (Math.random() > 0.5) {
			fallback().then(resolve, reject);
			return;
		}
		(resolve as any)();
	});
}
export function bareResolve(): Promise<string | undefined> {
	return new Promise((resolve) => {
		resolve();
	});
}
`,
		);
		const program = ts.createProgram([f], { strict: false, target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ESNext });
		const sf = program.getSourceFile(f)!;
		const tr = new SwiftTranslator(program.getTypeChecker(), new Map(), [sf], { pluginFiles: new Set([sf.fileName]), lenientFiles: new Set([sf.fileName]) });
		const out = tr.module(sf).code;
		const shapes = tr.shapesCode();
		assert.ok(out.includes('__resolvers2.resolve("")') || out.includes('__resolvers2.resolve(nil)'), `expected 0-arg resolve() on non-Void Promise to pass a value:\n${out}`);
		assert.ok(!shapes.includes('__h(__q0)'), `must not pass Void __q0 to (String) -> Void adapter:\n${shapes}`);
		assert.ok(out.includes('(__e: (String, Any?))'), `expected Object.entries(loaders).map to adapt (String, Any?) tuple elements:\n${out}`);
	} finally {
		rmSync(root, { recursive: true, force: true });
	}
});

test('Kotlin static field initialized to null stays nullable and object-literal method pads trailing optional args', () => {
	const root = realpathSync(mkdtempSync(join(tmpdir(), 'ns-kt-plugin-fixes-')));
	try {
		const f = join(root, 'index.ts');
		write(
			f,
			`export class DialogBox {
	private static current: DialogBox = null;
	static clear() { DialogBox.current = null; }
}
export const Helper = {
	build(a: string, b: string, c?: string): string {
		return a + b + (c || '');
	},
};
export function run() {
	return Helper.build('x', 'y');
}
`,
		);
		const program = ts.createProgram([f], { strict: false, target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ESNext });
		const sf = program.getSourceFile(f)!;
		const ktOut = new KotlinTranslator(program.getTypeChecker(), new Map(), [sf], { pluginFiles: new Set([sf.fileName]) }).module(sf).code;
		assert.ok(/var current: DialogBox\? = null/.test(ktOut), `expected nullable static field DialogBox? = null:\n${ktOut}`);
		assert.ok(ktOut.includes('"x", "y", null'), `expected Helper.build('x', 'y') to pad trailing optional arg with null:\n${ktOut}`);
	} finally {
		rmSync(root, { recursive: true, force: true });
	}
});

test('Math alias property (`Math = Math`) lowers `this.Math.floor(...)` natively in Swift & Kotlin and reads `jsMath` as a value in Kotlin', () => {
	const root = realpathSync(mkdtempSync(join(tmpdir(), 'ns-math-alias-')));
	try {
		const f = join(root, 'index.ts');
		write(
			f,
			`export class GridPager {
	readonly Math = Math;
	rowOf(i: number): number {
		return this.Math.floor(i / 5);
	}
	mathRef(): any {
		return this.Math;
	}
}
`,
		);
		const program = ts.createProgram([f], { strict: false, target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ESNext });
		const sf = program.getSourceFile(f)!;
		const ktOut = new KotlinTranslator(program.getTypeChecker(), new Map(), [sf]).module(sf).code;
		const swOut = new SwiftTranslator(program.getTypeChecker(), new Map(), [sf]).module(sf).code;
		assert.ok(ktOut.includes('java.lang.Math.floor('), `expected Kotlin this.Math.floor to lower natively:\n${ktOut}`);
		assert.ok(!ktOut.includes('jsCallMethod(Math,'), `must not emit bare Java Math class in Kotlin:\n${ktOut}`);
		assert.ok(ktOut.includes('jsMath'), `expected Kotlin this.Math value read to emit jsMath:\n${ktOut}`);
		assert.ok(swOut.includes('floor('), `expected Swift this.Math.floor to lower natively:\n${swOut}`);
	} finally {
		rmSync(root, { recursive: true, force: true });
	}
});

test('Kotlin inherited static methods reading this.name pass __receiverName polymorphically', () => {
	const root = realpathSync(mkdtempSync(join(tmpdir(), 'ns-kt-static-receiver-')));
	try {
		const f = join(root, 'index.ts');
		write(
			f,
			`export class Base {
	static on(ev: string): string {
		return this.addEventListener(ev);
	}
	static addEventListener(ev: string): string {
		return (this.name === 'Base' ? '*' : this.name) + ':' + ev;
	}
}
export class Sub extends Base {}
export function run(): string {
	return Base.addEventListener('a') + '|' + Sub.addEventListener('b') + '|' + Sub.on('c');
}
`,
		);
		const program = ts.createProgram([f], { strict: false, target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ESNext });
		const sf = program.getSourceFile(f)!;
		const ktOut = new KotlinTranslator(program.getTypeChecker(), new Map(), [sf]).module(sf).code;
		assert.ok(ktOut.includes('__receiverName: String = "Base"'), `expected __receiverName default param on Base statics:\n${ktOut}`);
		assert.ok(ktOut.includes('__receiverName = __receiverName'), `expected this.addEventListener to forward __receiverName:\n${ktOut}`);
		assert.ok(ktOut.includes('Base.addEventListener("b", __receiverName = "Sub")'), `expected Sub.addEventListener to pass __receiverName = "Sub":\n${ktOut}`);
		assert.ok(ktOut.includes('Base.on("c", __receiverName = "Sub")'), `expected Sub.on to pass __receiverName = "Sub":\n${ktOut}`);
		assert.ok(!ktOut.includes('jsGet(this, "name")'), `must not emit jsGet(this, "name") on Companion:\n${ktOut}`);
	} finally {
		rmSync(root, { recursive: true, force: true });
	}
});

test('mergePodsXcconfig lets App_Resources build.xcconfig override CocoaPods settings while still merging $(inherited) flags', () => {
	const root = realpathSync(mkdtempSync(join(tmpdir(), 'ns-merge-pods-xcconfig-')));
	try {
		write(
			join(root, 'build.xcconfig'),
			`EXCLUDED_ARCHS[sdk=iphonesimulator*] = x86_64
OTHER_LDFLAGS = $(inherited) -framework MediaPlayer
`,
		);
		write(
			join(root, 'Pods', 'Target Support Files', 'Pods-MyApp', 'Pods-MyApp.release.xcconfig'),
			`EXCLUDED_ARCHS[sdk=iphonesimulator*] = arm64
OTHER_LDFLAGS = $(inherited) -ObjC -framework FirebaseCore
PODS_ROOT = \${SRCROOT}/Pods
`,
		);
		mergePodsXcconfig(root, 'MyApp');
		const merged = readFileSync(join(root, 'build.release.xcconfig'), 'utf8');
		assert.match(merged, /EXCLUDED_ARCHS\[sdk=iphonesimulator\*\] = x86_64/);
		assert.doesNotMatch(merged, /EXCLUDED_ARCHS\[sdk=iphonesimulator\*\] = arm64/);
		assert.match(merged, /OTHER_LDFLAGS = \$\(inherited\) -framework MediaPlayer -ObjC -framework FirebaseCore/);
		assert.match(merged, /PODS_ROOT = \$\{SRCROOT\}\/Pods/);
	} finally {
		rmSync(root, { recursive: true, force: true });
	}
});

test('kitMember distinguishes static companion members from instance overrides of the same name', () => {
	const index = new Map<string, KitType>([
		[
			'Observable',
			{
				name: 'Observable',
				base: null,
				members: new Map([
					[
						'addEventListener',
						[
							{ kind: 'func', static: false, type: 'Unit', params: 'eventName: String?, callback: (EventData) -> Unit' },
							{ kind: 'func', static: true, type: 'Unit', params: 'eventName: String?, callback: (EventData) -> Unit, __receiverName: String = "Observable"' },
						],
					],
				]),
				props: new Set(),
			},
		],
		[
			'View',
			{
				name: 'View',
				base: 'Observable',
				members: new Map([
					['addEventListener', [{ kind: 'func', static: false, type: 'Unit', params: 'eventName: String?, callback: (EventData) -> Unit' }]],
				]),
				props: new Set(),
			},
		],
		['Page', { name: 'Page', base: 'View', members: new Map(), props: new Set() }],
	]);
	const stat = kitMember(index, 'Page', 'addEventListener', true);
	assert.ok(stat?.static, 'static lookup on Page should skip View instance override and find Observable companion');
	assert.ok(stat?.params?.includes('__receiverName: String'), `expected __receiverName param on static addEventListener, got: ${stat?.params}`);
	const inst = kitMember(index, 'Page', 'addEventListener', false);
	assert.equal(inst?.static, false);
	assert.ok(!inst?.params?.includes('__receiverName'), 'instance lookup should return View instance method');
});

test('Swift Float32Array.fill(0) stays non-throwing while BigInt64Array.fill(0) marks throws', () => {
	const root = realpathSync(mkdtempSync(join(tmpdir(), 'ns-typedarray-fill-')));
	try {
		const f = join(root, 'index.ts');
		write(
			f,
			`export class AudioBuf {
	ring = new Float32Array(16);
	big = new BigInt64Array(4);
	clear(): void {
		this.ring.fill(0);
	}
	clearBig(): void {
		this.big.fill(0n);
	}
	badBig(v: any): void {
		this.big.fill(v);
	}
}
`,
		);
		const program = ts.createProgram([f], { strict: false, target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ESNext });
		const sf = program.getSourceFile(f)!;
		const swOut = new SwiftTranslator(program.getTypeChecker(), new Map(), [sf]).module(sf).code;
		assert.match(swOut, /func clear\(\) \{[\s\S]*?self\.ring\.fill\(0\)/, `Float32Array.fill(0) must stay non-throwing:\n${swOut}`);
		assert.match(swOut, /func clearBig\(\) \{[\s\S]*?self\.big\.fill\(/, `BigInt64Array.fill(0n) must stay non-throwing:\n${swOut}`);
		assert.match(swOut, /func badBig\([^)]*\) throws \{[\s\S]*?try self\.big\.fill\(/, `BigInt64Array.fill(any) must throw:\n${swOut}`);
	} finally {
		rmSync(root, { recursive: true, force: true });
	}
});

test('Wave 8: builtin constructor values, Function.prototype, .constructor writes, Object.prototype methods, heterogeneous new Array, and void Array.reduce', () => {
	const root = realpathSync(mkdtempSync(join(tmpdir(), 'ns-wave8-fixes-')));
	try {
		const f = join(root, 'index.ts');
		write(
			f,
			`export function checkBuiltins(): boolean {
	const p1 = Object.getPrototypeOf(Map) === Function.prototype;
	const p2 = decodeURI.propertyIsEnumerable('length');
	const p3 = Error.prototype.isPrototypeOf(new Error('x'));
	const arr: any[] = [];
	arr.constructor = null;
	const mixed = new Array(true, 0, 'x', { toString() { return 'y'; } });
	const fnProto = decodeURI.prototype;
	function cb(a: number, b: number) { if (a > b) {} }
	[1, 2, 3].reduce(cb);
	const fnKeys = Object.keys(cb);
	const cls = class {};
	return p1 && !p2 && p3 && mixed.indexOf(0) === 1 && fnProto === undefined && fnKeys.length === 0 && typeof cls.name === 'string';
}
`,
		);
		const program = ts.createProgram([f], { strict: false, target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ESNext });
		const sf = program.getSourceFile(f)!;
		const swOut = new SwiftTranslator(program.getTypeChecker(), new Map(), [sf]).module(sf).code;
		const ktOut = new KotlinTranslator(program.getTypeChecker(), new Map(), [sf]).module(sf).code;
		assert.ok(swOut.includes('JSMap<Any?, Any?>.self') && swOut.includes('jsFunctionPrototype'), `expected Swift Map.self & jsFunctionPrototype:\n${swOut}`);
		assert.ok(ktOut.includes('JSMap::class.java') && ktOut.includes('jsFunctionPrototype'), `expected Kotlin JSMap::class.java & jsFunctionPrototype:\n${ktOut}`);
		assert.ok(swOut.includes('jsPropertyIsEnumerable(') && swOut.includes('jsIsPrototypeOf('), `expected Swift Object.prototype helpers:\n${swOut}`);
		assert.ok(ktOut.includes('jsPropertyIsEnumerable(') && ktOut.includes('jsIsPrototypeOf('), `expected Kotlin Object.prototype helpers:\n${ktOut}`);
		assert.ok(swOut.includes('JSArray<Any?>(') && ktOut.includes('jsArrayOf<Any?>('), `expected heterogeneous new Array -> JSArray<Any?>:\n${swOut}\n---\n${ktOut}`);
		assert.ok(swOut.includes('jsField(') && ktOut.includes('jsGet('), `expected function .prototype read via runtime helper:\n${swOut}\n---\n${ktOut}`);
		assert.ok(!ktOut.includes('(cb)('), `Kotlin void reduce must invoke named function directly:\n${ktOut}`);
		assert.ok(!ktOut.includes('jsObjectKeys(cb)'), `Kotlin user function passed to Object.keys must be wrapped as function value:\n${ktOut}`);
	} finally {
		rmSync(root, { recursive: true, force: true });
	}
});

test('Wave 9: DataView/TypedArray coercions, String args, Never closures, lib-method-write objects, Promise non-callable/arguments, optional global calls, Kotlin static blocks', () => {
	const root = mkdtempSync(join(tmpdir(), 'ns-wave9-'));
	try {
		const f = join(root, 'index.ts');
		write(
			f,
			`export class DualStatic {
	static a = 0;
	static {
		const x = 1;
		DualStatic.a += x;
	}
	static {
		const x = 2;
		DualStatic.a += x;
	}
}
export function checkWave9(): any {
	const dv = new DataView(new ArrayBuffer(8));
	const f32 = dv.getFloat32(0, 0 as any);
	const ta = new Int8Array(2);
	ta.set([1], '' as any);
	ta.valueOf = function () { return {} as any; };
	const s = String?.(42);
	const p = Promise.resolve(1).then(3 as any, 5 as any);
	const iter = ([] as never[]).values();
	const jsonObj = { toString: function () { throw new Error('boom'); } };
	return { f32, s, p, iter, jsonObj, a: DualStatic.a };
}
`,
		);
		const program = ts.createProgram([f], { strict: false, target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ESNext });
		const sf = program.getSourceFile(f)!;
		const swOut = new SwiftTranslator(program.getTypeChecker(), new Map(), [sf]).module(sf).code;
		const ktOut = new KotlinTranslator(program.getTypeChecker(), new Map(), [sf]).module(sf).code;
		assert.ok(swOut.includes('dv.getFloat32(0, jsTruthy(') || swOut.includes('dv.getFloat32(0, false)'), `expected Swift DataView ToBoolean coercion:\n${swOut}`);
		assert.ok(ktOut.includes('dv.getFloat32(0.0, jsTruthy(') || ktOut.includes('dv.getFloat32(0.0, false)'), `expected Kotlin DataView ToBoolean coercion:\n${ktOut}`);
		assert.ok(!swOut.includes('JSInt8Array(jsObject:') && !ktOut.includes('JSInt8Array.fromJS('), `object literal in valueOf override must not construct JSInt8Array:\n${swOut}\n---\n${ktOut}`);
		assert.ok(!ktOut.includes('String?.invoke('), `Kotlin optional global call String?.(42) must not emit String?.invoke:\n${ktOut}`);
		assert.ok(!swOut.includes('-> Never'), `Swift inferred throwing closure must not emit -> Never:\n${swOut}`);
		assert.ok(!ktOut.includes('JSIterator<Nothing>'), `Kotlin empty-array iterator must normalize Nothing -> Any?:\n${ktOut}`);
	} finally {
		rmSync(root, { recursive: true, force: true });
	}
});

test('deeply chained string method calls translate in linear time on Swift and Kotlin (strict mode)', () => {
	const root = mkdtempSync(join(tmpdir(), 'ns-deep-chain-'));
	try {
		const f = join(root, 'index.ts');
		const chain = Array.from({ length: 25 }, (_, i) => `\n\t\t.replace(/e${i}/g, '${i}')`).join('');
		write(f, `export function decode(text: string): string {\n\treturn text${chain};\n}\n`);
		const program = ts.createProgram([f], { strict: true, target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ESNext });
		const sf = program.getSourceFile(f)!;
		const t0 = Date.now();
		const swOut = new SwiftTranslator(program.getTypeChecker(), new Map(), [sf]).module(sf).code;
		const ktOut = new KotlinTranslator(program.getTypeChecker(), new Map(), [sf]).module(sf).code;
		const elapsed = Date.now() - t0;
		assert.ok(elapsed < 5000, `expected 25-deep string chain to translate in linear time, took ${elapsed}ms`);
		assert.ok(swOut.includes('e24') && ktOut.includes('e24'));
	} finally {
		rmSync(root, { recursive: true, force: true });
	}
});

test('Frame.navigate({ create }) boxes create via coerce so 1-arg ViewEntry.create(host?) compiles on Swift and Kotlin', () => {
	const root = mkdtempSync(join(tmpdir(), 'ns-frame-nav-create-'));
	try {
		const coreDts = join(root, 'node_modules', '@nativescript', 'core', 'index.d.ts');
		write(
			coreDts,
			`export class ViewBase {}
export class View extends ViewBase {}
export class Page extends View {}
export interface ViewEntry { moduleName?: string; create?: (host?: ViewBase) => View; }
export interface NavigationEntry extends ViewEntry { clearHistory?: boolean; }
export class Frame extends View { navigate(entry: string | NavigationEntry | (() => Page)): void; }
`,
		);
		const f = join(root, 'index.ts');
		write(
			f,
			`import { Frame, Page } from '@nativescript/core';
export function start(): Frame {
	const frame = new Frame();
	frame.navigate({ create: () => new Page() });
	frame.navigate({ create: (host) => new Page(), clearHistory: true });
	return frame;
}
`,
		);
		const program = ts.createProgram([f], {
			strict: false,
			target: ts.ScriptTarget.ES2022,
			module: ts.ModuleKind.ESNext,
			moduleResolution: ts.ModuleResolutionKind.Bundler,
			baseUrl: root,
			paths: { '@nativescript/core': [coreDts] },
		});
		const sf = program.getSourceFile(f)!;
		const seedNavKit = (index: Map<string, KitType>, initKey: string) => {
			const mk = (name: string, base: string | null, extra: [string, KitMember[]][] = []): KitType => ({
				name,
				base,
				declared: true,
				props: new Set(),
				members: new Map<string, KitMember[]>([[initKey, [{ kind: initKey === 'init' ? 'init' : 'func', params: '', type: name, static: false }]], ...extra]),
			});
			index.set('ViewBase', mk('ViewBase', null));
			index.set('View', mk('View', 'ViewBase'));
			index.set('Page', mk('Page', 'View'));
			index.set('Frame', mk('Frame', 'View', [['navigate', [{ kind: 'func', params: '_ entry: Any?', type: 'Void', static: false }]]]));
		};
		const sw = new SwiftTranslator(program.getTypeChecker(), new Map(), [sf], { lenientApp: true });
		const swIndex = (sw.core as unknown as { index: Map<string, KitType> }).index;
		swIndex.clear();
		seedNavKit(swIndex, 'init');
		const swOut = sw.module(sf).code;
		const kt = new KotlinTranslator(program.getTypeChecker(), new Map(), [sf], {
			lenientApp: true,
			core: (t) => {
				const c = new CoreKotlin(t);
				seedNavKit((c as unknown as { index: Map<string, KitType> }).index, '<ctor>');
				return c;
			},
		});
		const ktOut = kt.module(sf).code;
		assert.ok(swOut.includes('.navigate(JSObject([("create",'), `expected Swift Frame.navigate to use CoreAPI.navigate:\n${swOut}`);
		assert.ok(ktOut.includes('.navigate(JSObject("create" to'), `expected Kotlin Frame.navigate to use CoreKotlin.navigate:\n${ktOut}`);
		assert.doesNotMatch(swOut, /\)\(\)\s*\}\s*as\s+JSFunction/, `Swift Frame.navigate must box create via coerce instead of calling 0-arg ():\n${swOut}`);
		assert.doesNotMatch(ktOut, /\)\(\)\s*\}\)/, `Kotlin Frame.navigate must box create via coerce instead of calling 0-arg ():\n${ktOut}`);
	} finally {
		rmSync(root, { recursive: true, force: true });
	}
});

test('NOT_PLUGINS .d.ts imports (e.g. @nativescript/core 9.2.2 css-what) do not pull internal deps into pluginFiles', { skip }, () => {
	const root = realpathSync(mkdtempSync(join(tmpdir(), 'ns-core-dts-not-plugin-')));
	try {
		const f = join(root, 'index.ts');
		write(f, `import { View } from '@nativescript/core';\nexport const name = View.name;\n`);
		const plugins = new PluginSources({ app: root, platform: 'ios' });
		const { pluginFiles } = createProgram([f], new Map(), 'ios', modulesDir, plugins);
		assert.deepEqual(
			pluginFiles.filter((p) => p.includes('css-what')),
			[],
			`core .d.ts import of css-what must not be pulled into pluginFiles: ${pluginFiles.join(', ')}`,
		);
	} finally {
		rmSync(root, { recursive: true, force: true });
	}
});

test('Wave 10: recursive object literal shape, Array subclass, static method default value, Promise.allSettled([]), and chained tagged templates translate cleanly on Swift and Kotlin', () => {
	const root = mkdtempSync(join(tmpdir(), 'ns-wave10-'));
	try {
		const f = join(root, 'index.ts');
		write(
			f,
			`export const iterable = {
	[Symbol.iterator]() { return this; },
	next() { return { value: 1, done: false }; },
	get return() { return null; },
};
export class SubArr extends Array {
	constructor(a: any) { super(a); }
}
export class C {
	static m(a = 1, b = 2) { return a + b; }
}
export const ref = C.m;
export const emptySettled = Promise.allSettled([]);
export const tag: any = function (t: TemplateStringsArray) { return tag; };
export const chained = tag\`a\`\`b\`;
export function nullishAssign() {
	class Box {
		get #v() { return null as any; }
		set #v(_: any) {}
		run(): number { return (this.#v ??= 1); }
	}
	return new Box().run();
}
`,
		);
		const program = ts.createProgram([f], { strict: false, target: ts.ScriptTarget.ES2024, lib: ['lib.esnext.d.ts'] });
		const sf = program.getSourceFile(f)!;
		const sw = new SwiftTranslator(program.getTypeChecker(), new Map(), [sf]);
		const swMod = sw.module(sf);
		const swOut = swMod.code + '\n' + swMod.init;
		const kt = new KotlinTranslator(program.getTypeChecker(), new Map(), [sf]);
		const ktMod = kt.module(sf);
		const ktOut = ktMod.code + '\n' + ktMod.init;
		assert.ok(swOut.includes('required init(arrayLiteral'), `Swift Array subclass needs required init(arrayLiteral):\n${swOut}`);
		assert.ok(swOut.includes('super.init(jsSingle:'), `Swift Array subclass super(a) should use jsSingle:\n${swOut}`);
		assert.ok(swOut.includes('JSPromise<JSArray<Any?>>.resolve(JSArray<Any?>())'), `Swift Promise.allSettled([]) should resolve empty JSArray<Any?>:\n${swOut}`);
		assert.ok(ktOut.includes('JSPromise.resolve(JSArray<Any?>())'), `Kotlin Promise.allSettled([]) should resolve empty JSArray<Any?>:\n${ktOut}`);
		assert.ok(swOut.includes('jsCall('), `Swift chained tagged template should use jsCall:\n${swOut}`);
		assert.ok(ktOut.includes('jsCall('), `Kotlin chained tagged template should use jsCall:\n${ktOut}`);
		const swObjects = sw.shapesCode();
		assert.equal((swObjects.match(/final class Object_\w*jsSymbolIterator\w*/g) ?? []).length, 1, `recursive object literal should produce one shape:\n${swObjects}`);
		assert.ok(swObjects.includes('JSIterableValue'), `accessor shape with [Symbol.iterator] should conform to JSIterableValue:\n${swObjects}`);
	} finally {
		rmSync(root, { recursive: true, force: true });
	}
});
