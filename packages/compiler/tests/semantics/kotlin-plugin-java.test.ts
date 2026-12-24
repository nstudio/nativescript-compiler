// A plugin's code calling and subclassing the Java classes of its own library (a Gradle dependency, here a jar javac
// builds), declared by typings its `references.d.ts` references, translated to Kotlin as the Android build does.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createProgram } from '../../src/program/program.ts';
import { Translator } from '../../src/kotlin/translator.ts';
import { translateKotlinModules } from '../../src/kotlin/app-modules.ts';
import { AndroidNativeAPI } from '../../src/kotlin/native/api.ts';
import { androidClassPath } from '../../src/kotlin/native/classpath.ts';
import { typingsNear } from '../../src/plugins/source.ts';
import type { PluginSources } from '../../src/plugins/source.ts';

const modulesDir = join(dirname(fileURLToPath(import.meta.url)), '..', 'node_modules');
const javac = spawnSync('javac', ['-version']).status === 0 && spawnSync('jar', ['--version']).status === 0;
const skip = !javac ? 'needs a JDK (javac, jar)' : !existsSync(join(modulesDir, '@nativescript/types-android')) ? 'needs the suite modules (npm ci --prefix tests)' : false;

const JAVA: Record<string, string> = {
	'com/example/charts/Entry.java': 'package com.example.charts;\npublic class Entry {\n  public String label;\n  public Entry() {}\n}\n',
	'com/example/charts/Formatter.java': 'package com.example.charts;\npublic abstract class Formatter {\n  public Formatter() {}\n  public abstract String format(float value);\n  public String label(float value, Entry entry) { return format(value); }\n}\n',
	'com/example/charts/Order.java': 'package com.example.charts;\npublic enum Order { BAR, LINE }\n',
	'com/example/charts/Data.java': 'package com.example.charts;\npublic class Data {}\n',
	'com/example/charts/BarData.java': 'package com.example.charts;\npublic class BarData extends Data {}\n',
	'com/example/charts/Chart.java': 'package com.example.charts;\npublic class Chart<T extends Data> {\n  public void invalidate() {}\n  public T getData() { return null; }\n  public void setEntries(Entry[] entries) {}\n  public void setOrder(Order order) {}\n  public void setColors(java.util.List<Integer> colors) {}\n  public void setColors(int... colors) {}\n}\n',
	'com/example/charts/BarChart.java': 'package com.example.charts;\npublic class BarChart extends Chart<BarData> {}\n',
};

const TYPINGS = `declare module com {
	export module example {
		export module charts {
			export class Entry { public static class: java.lang.Class<com.example.charts.Entry>; public label: string; public constructor(); }
			export abstract class Formatter {
				public static class: java.lang.Class<com.example.charts.Formatter>;
				public constructor();
				public format(value: number): string;
				public label(value: number, entry: com.example.charts.Entry): string;
			}
			export class Order { public static class: java.lang.Class<com.example.charts.Order>; public static BAR: com.example.charts.Order; public static LINE: com.example.charts.Order; }
			export class Data { public constructor(); }
			export class BarData extends com.example.charts.Data { public constructor(); }
			export class Chart<T> {
				public constructor();
				public invalidate(): void;
				public getData(): T;
				public setEntries(entries: androidNative.Array<com.example.charts.Entry>): void;
				public setOrder(order: com.example.charts.Order): void;
				public setColors(colors: java.util.List<java.lang.Integer>): void;
				public setColors(colors: androidNative.Array<number>): void;
			}
			export class BarChart extends com.example.charts.Chart<com.example.charts.BarData> { public constructor(); }
		}
	}
}
`;

const SOURCE = `@NativeClass()
export class SuffixFormatter extends com.example.charts.Formatter {
	private _suffix: string;

	constructor(suffix: string) {
		super();
		this._suffix = suffix;
		return global.__native(this);
	}

	public format(value: number): string {
		return value + this._suffix;
	}

	public label(value: number, entry: com.example.charts.Entry): string {
		return entry ? entry.label : super.label(value, entry);
	}
}

export function legend(chart: com.example.charts.Chart<any>, count: number): void {
	const entries = Array.create(com.example.charts.Entry, count);
	for (let i = 0; i < count; i++) entries[i] = new com.example.charts.Entry();
	chart.setEntries(entries);
}

export function order(chart: com.example.charts.BarChart, key: 'BAR' | 'LINE'): void {
	chart.setOrder(com.example.charts.Order[key]);
	const colors = new java.util.ArrayList<java.lang.Integer>();
	colors.add(java.lang.Integer.valueOf(3));
	chart.setColors(colors);
	legend(chart, 2);
	const stamp = new java.util.Date(0);
	console.log(stamp.getTime());
}

export function percent(): unknown {
	const Ctor = com.example.charts.Formatter as unknown as new (impl: object) => unknown;
	return new Ctor({
		format(value: number): string {
			return value + '%';
		},
	});
}
`;

// The package root declared untyped: the base and its methods are found on the classpath.
const UNTYPED = `declare const com: any;

@NativeClass()
export class LooseFormatter extends com.example.charts.Formatter {
	format(value: any): string {
		return '' + value;
	}

	label(value: any, entry: any): string {
		return super.label(value, entry);
	}
}
`;

test("a plugin's Java library, declared by typings its references.d.ts references: subclassed, its arrays, enums and generics as Kotlin types them", { skip }, () => {
	const dir = mkdtempSync(join(tmpdir(), 'ns-plugin-java-'));
	try {
		for (const [file, text] of Object.entries(JAVA)) {
			mkdirSync(dirname(join(dir, 'java', file)), { recursive: true });
			writeFileSync(join(dir, 'java', file), text);
		}
		const built = spawnSync('javac', ['-d', join(dir, 'classes'), ...Object.keys(JAVA).map((f) => join(dir, 'java', f))], { encoding: 'utf8' });
		assert.equal(built.status, 0, built.stderr);
		assert.equal(spawnSync('jar', ['cf', join(dir, 'charts.jar'), '-C', join(dir, 'classes'), '.']).status, 0);

		const plugin = join(dir, 'plugin');
		mkdirSync(join(plugin, 'types'), { recursive: true });
		writeFileSync(join(plugin, 'references.d.ts'), '/// <reference path="./types/android!Charts.d.ts" />\n/// <reference path="./types/objc!Charts.d.ts" />\n');
		writeFileSync(join(plugin, 'types', 'android!Charts.d.ts'), TYPINGS);
		writeFileSync(join(plugin, 'types', 'objc!Charts.d.ts'), 'declare class ChartViewBase extends NSObject {}\n');
		const file = join(plugin, 'index.android.ts');
		writeFileSync(file, SOURCE);
		const loose = join(plugin, 'loose.android.ts');
		writeFileSync(loose, UNTYPED);

		const typings = typingsNear([file], 'android', plugin);
		assert.deepEqual(typings, [join(plugin, 'references.d.ts'), join(plugin, 'types', 'android!Charts.d.ts')]);

		const sources = { all: () => [{ root: plugin }], has: () => false, hasOrShipsSource: () => false } as unknown as PluginSources;
		const { checker, program, files } = createProgram([file, loose, ...typings], new Map(), 'android', modulesDir, sources);
		const translator = new Translator(checker, new Map(), files, {
			pluginFiles: [file, loose],
			appModule: 'org.example.app',
			native: (t) => {
				const api = new AndroidNativeAPI(t, androidClassPath(null, { archives: [join(dir, 'charts.jar')], dependencies: [] }));
				for (const typing of typings) api.pluginTypings.add(typing);
				return api;
			},
		});
		const code = translateKotlinModules(translator, program, [file, loose])
			.map((m) => m.code)
			.join('\n');
		const has = (re: RegExp, what: string) => assert.match(code, re, `${what}\n${code}`);
		has(/^class SuffixFormatter : com\.example\.charts\.Formatter \{/m, 'a subclass of the library class');
		has(/constructor\(suffix: String\?\) : super\(\)/, 'its constructor calling the Java constructor');
		has(/override fun format\(value: Float\): String/, "an override with Java's signature");
		has(/override fun label\(value: Float, entry: com\.example\.charts\.Entry\): String/, "an override with Java's signature");
		has(/super\.label\(/, "the superclass's method called");
		has(/@JvmField var _suffix: String\? = null/, "a plugin's field unset until assigned");
		has(/val entries: Array<com\.example\.charts\.Entry\?> = arrayOfNulls<com\.example\.charts\.Entry>\(/, 'Array.create of a library class, held as the Java array');
		has(/entries\[\(i\)\.toInt\(\)\] = com\.example\.charts\.Entry\(\)/, 'an element of the held array set in place');
		has(/\.setEntries\(entries\)/, 'the held array passed as it is');
		has(/com\.example\.charts\.Order\.valueOf\(/, 'a Java enum constant by name');
		has(/val colors: java\.util\.ArrayList<Int> = java\.util\.ArrayList\(\)/, "a Java box as Kotlin's type argument");
		has(/\.setColors\(colors\)/, 'a generic collection passed as Java takes it, no cast');
		has(/fun legend\(chart: com\.example\.charts\.Chart<out com\.example\.charts\.Data>\?/, '`Chart<any>` holding any chart');
		has(/val stamp: java\.util\.Date = java\.util\.Date\(/, 'java.util.Date as the Java class, not a JavaScript Date');
		has(/return object : com\.example\.charts\.Formatter\(\) \{/, 'an implementation made through an alias the code retypes');
		has(/^class LooseFormatter : com\.example\.charts\.Formatter \{/m, 'a subclass of a class an untyped package root names');
		has(/super\.label\(jsToNumber\(value\)/, 'its superclass method called directly');
	} finally {
		rmSync(dir, { recursive: true, force: true });
	}
});

test('untyped argument to a Kotlin Function1<-Param;Unit;> setter casts to ((Param) -> kotlin.Unit)? instead of Function1<*, *>?', { skip }, () => {
	const dir = mkdtempSync(join(tmpdir(), 'ns-plugin-fn1-'));
	try {
		const filesJava: Record<string, string> = {
			'kotlin/Unit.java': 'package kotlin; public final class Unit { public static final Unit INSTANCE = new Unit(); }',
			'kotlin/jvm/functions/Function1.java': 'package kotlin.jvm.functions; public interface Function1<P1, R> { R invoke(P1 p1); }',
			'com/example/cal/Month.java': 'package com.example.cal; public class Month {}',
			'com/example/cal/CalendarView.java': 'package com.example.cal; public class CalendarView { public void setMonthScrollListener(kotlin.jvm.functions.Function1<? super Month, kotlin.Unit> listener) {} }',
		};
		for (const [file, text] of Object.entries(filesJava)) {
			mkdirSync(dirname(join(dir, 'java', file)), { recursive: true });
			writeFileSync(join(dir, 'java', file), text);
		}
		const built = spawnSync('javac', ['-d', join(dir, 'classes'), ...Object.keys(filesJava).map((f) => join(dir, 'java', f))], { encoding: 'utf8' });
		assert.equal(built.status, 0, built.stderr);
		assert.equal(spawnSync('jar', ['cf', join(dir, 'cal.jar'), '-C', join(dir, 'classes'), '.']).status, 0);

		const plugin = join(dir, 'plugin');
		mkdirSync(plugin, { recursive: true });
		const typing = join(plugin, 'android.d.ts');
		writeFileSync(
			typing,
			'declare namespace com.example.cal { class Month {} class CalendarView { setMonthScrollListener(listener: any): void; } }\n',
		);
		const file = join(plugin, 'index.android.ts');
		writeFileSync(
			file,
			'export function attach(cv: com.example.cal.CalendarView, makeListener: () => any) { cv.setMonthScrollListener(makeListener()); }\n',
		);
		const sources = { all: () => [{ root: plugin }], has: () => false, hasOrShipsSource: () => false } as unknown as PluginSources;
		const { checker, program, files } = createProgram([file, typing], new Map(), 'android', modulesDir, sources);
		const translator = new Translator(checker, new Map(), files, {
			pluginFiles: [file],
			appModule: 'org.example.app',
			native: (t) => {
				const api = new AndroidNativeAPI(t, androidClassPath(null, { archives: [join(dir, 'cal.jar')], dependencies: [] }));
				api.pluginTypings.add(typing);
				return api;
			},
		});
		const code = translateKotlinModules(translator, program, [file])
			.map((m) => m.code)
			.join('\n');
		assert.match(code, /jsAs<\(\(com\.example\.cal\.Month\) -> kotlin\.Unit\)\?>/, `expected Kotlin function type cast:\n${code}`);
		assert.doesNotMatch(code, /kotlin\.jvm\.functions\.Function1<\*, \*>/, `must not degrade contravariant Function1 to star-projected Function1<*, *>:\n${code}`);
	} finally {
		rmSync(dir, { recursive: true, force: true });
	}
});

test('void Java overrides taking array/varargs parameters await the realm thread while plain void notifications post later', { skip }, () => {
	const dir = mkdtempSync(join(tmpdir(), 'ns-plugin-guard-'));
	try {
		const filesJava: Record<string, string> = {
			'com/example/io/Listener.java': 'package com.example.io; public interface Listener { void call(Object... args); }',
			'com/example/io/Sink.java': 'package com.example.io; public interface Sink { void onData(byte[] buf, int len); void onDone(String tag); }',
		};
		for (const [file, text] of Object.entries(filesJava)) {
			mkdirSync(dirname(join(dir, 'java', file)), { recursive: true });
			writeFileSync(join(dir, 'java', file), text);
		}
		const built = spawnSync('javac', ['-d', join(dir, 'classes'), ...Object.keys(filesJava).map((f) => join(dir, 'java', f))], { encoding: 'utf8' });
		assert.equal(built.status, 0, built.stderr);
		assert.equal(spawnSync('jar', ['cf', join(dir, 'io.jar'), '-C', join(dir, 'classes'), '.']).status, 0);

		const plugin = join(dir, 'plugin');
		mkdirSync(plugin, { recursive: true });
		const file = join(plugin, 'index.android.ts');
		writeFileSync(
			file,
			`declare const com: any;
export function make() {
  const l = new com.example.io.Listener({ call(args: any) { console.log(args); } });
  const s = new com.example.io.Sink({ onData(buf: any, len: any) { console.log(len); }, onDone(tag: any) { console.log(tag); } });
  return [l, s];
}\n`,
		);
		const sources = { all: () => [{ root: plugin }], has: () => false, hasOrShipsSource: () => false } as unknown as PluginSources;
		const { checker, program, files } = createProgram([file], new Map(), 'android', modulesDir, sources);
		const translator = new Translator(checker, new Map(), files, {
			pluginFiles: [file],
			appModule: 'org.example.app',
			native: (t) => new AndroidNativeAPI(t, androidClassPath(null, { archives: [join(dir, 'io.jar')], dependencies: [] })),
		});
		const code = translateKotlinModules(translator, program, [file])
			.map((m) => m.code)
			.join('\n');
		assert.match(code, /return it\.await \{ this\.call\(args\) \}/, `varargs void listener must await so caller mutations complete before return:\n${code}`);
		assert.match(code, /return it\.await \{ this\.onData\(buf, len\) \}/, `array-buffer void callback must await before caller reuses buffer:\n${code}`);
		assert.match(code, /return it\.later \{ this\.onDone\(tag\) \}/, `non-array void notification should still post later:\n${code}`);
	} finally {
		rmSync(dir, { recursive: true, force: true });
	}
});

test('widened Java override parameters still cast to narrower nullable targets in library mode', { skip }, () => {
	const dir = mkdtempSync(join(tmpdir(), 'ns-plugin-widened-'));
	try {
		const filesJava: Record<string, string> = {
			'com/example/ui/BaseActivity.java': 'package com.example.ui; public class BaseActivity {}',
			'com/example/ui/SubActivity.java': 'package com.example.ui; public class SubActivity extends BaseActivity {}',
			'com/example/ui/Lifecycle.java': 'package com.example.ui; public interface Lifecycle { void onCreated(BaseActivity activity); }',
		};
		for (const [file, text] of Object.entries(filesJava)) {
			mkdirSync(dirname(join(dir, 'java', file)), { recursive: true });
			writeFileSync(join(dir, 'java', file), text);
		}
		const built = spawnSync('javac', ['-d', join(dir, 'classes'), ...Object.keys(filesJava).map((f) => join(dir, 'java', f))], { encoding: 'utf8' });
		assert.equal(built.status, 0, built.stderr);
		assert.equal(spawnSync('jar', ['cf', join(dir, 'ui.jar'), '-C', join(dir, 'classes'), '.']).status, 0);

		const dts = join(dir, 'ui.d.ts');
		writeFileSync(
			dts,
			`declare module com {
  export module example {
    export module ui {
      export class BaseActivity {}
      export class SubActivity extends com.example.ui.BaseActivity {}
      export class Lifecycle { onCreated(activity: com.example.ui.BaseActivity): void; }
    }
  }
}\n`,
		);
		const file = join(dir, 'lifecycle.android.ts');
		writeFileSync(
			file,
			`@NativeClass()
export class Callbacks extends com.example.ui.Lifecycle {
  current!: com.example.ui.SubActivity;
  onCreated(activity: com.example.ui.SubActivity) {
    this.current = activity;
    this.handle(activity);
  }
  handle(activity: com.example.ui.SubActivity) {}
}\n`,
		);
		const { checker, program, files } = createProgram([file, dts], new Map(), 'android', modulesDir);
		const translator = new Translator(checker, new Map(), files, {
			lenient: true,
			library: { identities: new Set(), counterpart: () => null, moduleName: () => 'Core_lifecycle' },
			appModule: 'org.example.app',
			native: (t) => {
				const api = new AndroidNativeAPI(t, androidClassPath(null, { archives: [join(dir, 'ui.jar')], dependencies: [] }));
				api.pluginTypings.add(dts);
				return api;
			},
		});
		const code = translateKotlinModules(translator, program, [file])
			.map((m) => m.code)
			.join('\n');
		assert.match(code, /this\.current = \(\(activity as com\.example\.ui\.BaseActivity\) as com\.example\.ui\.SubActivity\?\)/, `widened override parameter must cast on nullable field assignment:\n${code}`);
		assert.match(code, /this\.handle\(\(\(activity as com\.example\.ui\.BaseActivity\) as com\.example\.ui\.SubActivity\?\)\)/, `widened override parameter must cast on nullable argument:\n${code}`);
	} finally {
		rmSync(dir, { recursive: true, force: true });
	}
});
