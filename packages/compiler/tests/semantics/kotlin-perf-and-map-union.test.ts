import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import ts from 'typescript';
import { Translator as KotlinTranslator } from '../../src/kotlin/translator.ts';
import { Translator as SwiftTranslator } from '../../src/swift/translator.ts';
import { fixedKey } from '../../src/semantics/translator-methods.ts';

function compileProgram(files: Record<string, string>, strict = true) {
	const options: ts.CompilerOptions = {
		target: ts.ScriptTarget.ES2022,
		module: ts.ModuleKind.ESNext,
		moduleResolution: ts.ModuleResolutionKind.Bundler,
		strict,
		noEmit: true,
	};
	const host = ts.createCompilerHost(options);
	const readLib = host.getSourceFile.bind(host);
	host.getSourceFile = (name, version) => (Object.hasOwn(files, name) ? ts.createSourceFile(name, files[name], version, true) : readLib(name, version));
	host.fileExists = (name) => Object.hasOwn(files, name) || ts.sys.fileExists(name);
	host.readFile = (name) => (Object.hasOwn(files, name) ? files[name] : ts.sys.readFile(name));
	host.directoryExists = (dir) => dir === '/app' || (ts.sys.directoryExists?.(dir) ?? false);
	const names = Object.keys(files);
	const program = ts.createProgram(names, options, host);
	return { program, checker: program.getTypeChecker(), sf: (name: string) => program.getSourceFile(name)! };
}

test('Issue #89: for..of over Map | Array union emits dynamic iterator instead of .entries() on LUB Any (Kotlin & Swift)', () => {
	const file = '/app/main.ts';
	const { checker, sf } = compileProgram({
		[file]: `
			export class Style {
				private _overrides?: Map<string, string>;
				apply(css: Map<string, string>) {
					const overrides = this._overrides;
					for (const [key, v] of overrides ?? []) css.set(key, v);
				}
			}
		`,
	});
	const source = sf(file);
	const kt = new KotlinTranslator(checker, new Map(), [source]).module(source).code;
	const sw = new SwiftTranslator(checker, new Map(), [source]).module(source).code;
	assert.doesNotMatch(kt, /\.entries\(\)/, `Kotlin must not call .entries() on Map | Array union:\n${kt}`);
	assert.match(kt, /jsIteratorOf\(/, `Kotlin expected jsIteratorOf for Map | Array union:\n${kt}`);
	assert.doesNotMatch(sw, /\.entries\(\)/, `Swift must not call .entries() on Map | Array union:\n${sw}`);
	assert.match(sw, /jsIteratorOf\(/, `Swift expected jsIteratorOf for Map | Array union:\n${sw}`);
});

test('Issue #84: fixedKey accepts merged class+interface readonly symbols and Kotlin indexes fixed symbol subsets in JSKeyIndex', () => {
	const dts = '/app/props.d.ts';
	const main = '/app/main.ts';
	const { checker, sf } = compileProgram({
		[dts]: `
			export interface Prop<T> {
				readonly setNative: symbol;
				readonly getDefault: symbol;
			}
			export declare class Prop<T> {
				readonly setNative: symbol;
				readonly getDefault: symbol;
			}
			export declare const p1: Prop<number>;
			export declare const p2: Prop<number>;
			export declare const p3: Prop<number>;
		`,
		[main]: `
			import { p1, p2, p3 } from './props';
			let dynSym = Symbol('dyn');
			export class Widget {
				[p1.getDefault]() { return 1; }
				[p2.getDefault]() { return 2; }
				[p3.getDefault]() { return 3; }
				[dynSym]() { return 4; }
			}
		`,
	});
	const source = sf(main);
	let checked = 0;
	const visit = (n: ts.Node) => {
		if (ts.isComputedPropertyName(n) && ts.isPropertyAccessExpression(n.expression) && n.expression.name.text === 'getDefault') {
			assert.equal(fixedKey(n.expression, checker), true, `expected fixedKey true for merged class+interface readonly ${n.expression.getText()}`);
			checked++;
		}
		ts.forEachChild(n, visit);
	};
	visit(source);
	assert.equal(checked, 3);

	const kt = new KotlinTranslator(checker, new Map(), [source]).module(source).code;
	assert.match(kt, /private object JSSymbolKeys \{ val index = JSKeyIndex\(3\)/, `expected JSKeyIndex(3) for fixed symbol subset:\n${kt}`);
	assert.match(kt, /override fun jsHasDeclaredSymbol\(key: String\): Boolean = JSSymbolKeys\.index\.of\(key\) >= 0/, `expected O(1) jsHasDeclaredSymbol backed by JSKeyIndex:\n${kt}`);
});

test('Issues #85, #86, #88: Kotlin symbol collection avoids dropLast/+, this-methods use nullary/unary/binary, and multi-key jsKeys uses ArrayList', () => {
	const file = '/app/main.ts';
	const { checker, sf } = compileProgram({
		[file]: `
			const s1 = Symbol('a');
			const s2 = Symbol('b');
			export class Base {
				[s1] = 1;
				a = 1;
				b = 2;
				c?: string;
				d?: number;
				e?: boolean;
			}
			export class Sub extends Base {
				[s2] = 2;
			}
			export const getter = function (this: Base) { return this.a; };
			export const setter1 = function (this: Base, v: number) { this.a = v; };
			export const setter2 = function (this: Base, v: number, origin?: string) { this.a = v; void origin; };
		`,
	});
	const source = sf(file);
	const kt = new KotlinTranslator(checker, new Map(), [source]).module(source).code;
	assert.doesNotMatch(kt, /\.dropLast\(/, `must not allocate dropLast copies in jsSymbolKeys:\n${kt}`);
	assert.match(kt, /override fun jsCollectSymbolKeys\(out: MutableList<String>\)/, `expected accumulator jsCollectSymbolKeys:\n${kt}`);
	assert.match(kt, /JSMethod\.nullary/, `expected JSMethod.nullary for 0-arg this-function:\n${kt}`);
	assert.match(kt, /JSMethod\.unary/, `expected JSMethod.unary for 1-arg this-function:\n${kt}`);
	assert.match(kt, /JSMethod\.binary/, `expected JSMethod.binary for 2-arg this-function:\n${kt}`);
	assert.match(kt, /ArrayList<String>\(/, `expected single ArrayList<String> accumulator:\n${kt}`);
	assert.doesNotMatch(kt, /ArrayList<String>\([^)]*\)\.apply \{/, `must not use .apply on ArrayList (shadows this and SequencedCollection.first):\n${kt}`);
	assert.doesNotMatch(kt, /listOf\("a"\)\s*\+\s*listOf\("b"\)/, `must not chain + listOf(...) for multi-key jsKeys:\n${kt}`);
});

test('Kotlin jsKeys keeps Error subclass own fields before super.jsKeys and never shadows this/first (160, 1922, 892)', () => {
	const file = '/app/main.ts';
	const { checker, sf } = compileProgram({
		[file]: `
			export class CodedError extends Error {
				code = 'E_CODE';
				detail?: string;
			}
			export class Pair {
				first = 1;
				second = 2;
			}
			Object.defineProperty(new Pair(), 'first', { value: 10, enumerable: false });
		`,
	});
	const source = sf(file);
	const kt = new KotlinTranslator(checker, new Map(), [source]).module(source).code;
	assert.match(kt, /class CodedError[\s\S]*?override val jsKeys: List<String> get\(\) = ArrayList<String>\(\d+\)\.also \{ __k -> __k\.add\("code"\); if \(detail != null\) __k\.add\("detail"\); __k\.addAll\(super\.jsKeys\) \}/, `CodedError must emit own keys before super.jsKeys:\n${kt}`);
	assert.match(kt, /class Pair__main[\s\S]*?ArrayList<String>\(\d+\)\.also \{ __k -> __k\.addAll\(jsDefinedKeys\(this, "first"/, `Pair must use .also { __k -> ... } so jsDefinedKeys(this, ...) receives Pair, not ArrayList:\n${kt}`);
	assert.doesNotMatch(kt, /ArrayList<String>\([^)]*\)\.apply \{/, `must not use .apply on ArrayList:\n${kt}`);
});

test('Issue #87: Android release configuration strips Kotlin Intrinsics null-check assertions', () => {
	const root = join(import.meta.dirname, '..', '..');
	const consumerRules = readFileSync(join(root, 'kit-android', 'consumer-rules.pro'), 'utf8');
	const kitGradle = readFileSync(join(root, 'kit-android', 'build.gradle.kts'), 'utf8');
	const appBuild = readFileSync(join(root, 'src', 'targets', 'android', 'build.ts'), 'utf8');
	assert.match(consumerRules, /-assumenosideeffects class kotlin\.jvm\.internal\.Intrinsics/, 'consumer-rules.pro must strip Intrinsics checks');
	assert.match(consumerRules, /checkNotNullParameter/, 'consumer-rules.pro must list checkNotNullParameter');
	assert.match(kitGradle, /-Xno-param-assertions/, 'kit-android/build.gradle.kts must pass -Xno-param-assertions on Release');
	assert.match(appBuild, /-Xno-param-assertions/, 'targets/android/build.ts must pass -Xno-param-assertions on Release');
});
