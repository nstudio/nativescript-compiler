import test from 'node:test';
import assert from 'node:assert/strict';
import ts from 'typescript';
import { Translator as SwiftTranslator } from '../../src/swift/translator.ts';
import { translateModules, addInterfaces } from '../../src/swift/app-modules.ts';
import { Translator as KotlinTranslator } from '../../src/kotlin/translator.ts';
import { translateKotlinModules, addKotlinInterfaces } from '../../src/kotlin/app-modules.ts';
import { SourceLines } from '../../src/program/source-lines.ts';

function compileSwift(source: string) {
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
	const sw = new SwiftTranslator(program.getTypeChecker(), new Map(), program.getSourceFiles());
	const mods = translateModules(sw, program, [file]);
	addInterfaces(sw, mods);
	return [...mods.map((m) => m.code), sw.shapesCode()].join('\n');
}

test('Swift peepholes: inline expression-bodied .forEach arrows avoid double-wrapped closures and discarded __assigned IIFEs', () => {
	const code = compileSwift(`
		export class FilterState {
			private _dims: string[] = ['a', 'b'];
			private _values: Record<string, string> = {};
			reset() {
				this._dims.forEach((dim) => (this._values[dim] = ''));
			}
		}
	`);
	assert.doesNotMatch(code, /__assigned\d+/, `Should not wrap Void .forEach assignment in __assigned IIFE:\n${code}`);
	assert.doesNotMatch(code, /_ = (?:try )?\(\{ \(dim/, `Should not double-wrap .forEach arrow closure:\n${code}`);
	assert.match(code, /\.forEach\(\{ \(dim: String\) -> Void in/, `Should emit direct non-throwing Void closure:\n${code}`);
});

test('Swift peepholes: deduplicate pure identical logical conditions (x && x !== undefined) and simplify single-span templates', () => {
	const code = compileSwift(`
		export function check(emitter: { id: string } | undefined, val: number | null): string {
			if (emitter && emitter !== undefined) {
				const s = \`\${val ?? ''}\`;
				return String(s) + emitter.id;
			}
			return '';
		}
	`);
	assert.doesNotMatch(code, /emitter != nil && emitter != nil/, `Should deduplicate identical nil checks:\n${code}`);
	assert.doesNotMatch(code, /jsToString\("\\\(/, `Should not double-wrap template string in jsToString:\n${code}`);
});

test('kit-apple parity (#84/#85): Swift symbol-keyed classes use jsCollectSymbolKeys(into:) without dropLast and guard keySwitch with !jsIsSymbolKey', () => {
	const code = compileSwift(`
		const s1 = Symbol('a');
		const s2 = Symbol('b');
		export class Base {
			[s1] = 1;
			name = 'base';
		}
		export class Sub extends Base {
			[s2] = 2;
			title = 'sub';
		}
	`);
	assert.match(code, /func jsCollectSymbolKeys\(into out: inout \[String\]\)/, `Base should emit jsCollectSymbolKeys(into:):\n${code}`);
	assert.match(code, /override func jsCollectSymbolKeys\(into out: inout \[String\]\) \{ super\.jsCollectSymbolKeys\(into: &out\)/, `Sub should override jsCollectSymbolKeys(into:):\n${code}`);
	assert.doesNotMatch(code, /\.dropLast\(/, `Must not use dropLast copies for jsSymbolKeys:\n${code}`);
	assert.match(code, /if !jsIsSymbolKey\(key\)/, `keySwitch with symbols should guard string length switch with !jsIsSymbolKey(key):\n${code}`);
});

test('Release comment compaction: app builds strip node_modules JSDoc while keeping app-authored JSDoc on Swift & Kotlin', () => {
	const files: Record<string, string> = {
		'/app/node_modules/rxjs/observable.ts': `/** Verbose RxJS third-party doc block. */\nexport function thirdPartyHelper(): number { return 1; }`,
		'/app/main.ts': `import { thirdPartyHelper } from './node_modules/rxjs/observable';\n/** App-owned doc comment. */\nexport function appEntry(): number { return thirdPartyHelper(); }`,
	};
	const opts: ts.CompilerOptions = {
		target: ts.ScriptTarget.ES2022,
		module: ts.ModuleKind.ESNext,
		moduleResolution: ts.ModuleResolutionKind.Bundler,
		strict: true,
		noEmit: true,
	};
	const host = ts.createCompilerHost(opts);
	const orig = host.getSourceFile.bind(host);
	host.getSourceFile = (name, lang) => (name in files ? ts.createSourceFile(name, files[name], lang, true) : orig(name, lang));
	host.fileExists = (f) => f in files || ts.sys.fileExists(f);
	host.readFile = (f) => (f in files ? files[f] : ts.sys.readFile(f));
	const fileNames = Object.keys(files);
	const program = ts.createProgram(fileNames, opts, host);

	const sw = new SwiftTranslator(program.getTypeChecker(), new Map(), program.getSourceFiles());
	const swMods = translateModules(sw, program, fileNames);
	addInterfaces(sw, swMods);
	const swAll = swMods.map((m) => m.code).join('\n');
	assert.doesNotMatch(swAll, /Verbose RxJS third-party doc block/);
	assert.match(swAll, /App-owned doc comment/);

	const kt = new KotlinTranslator(program.getTypeChecker(), new Map(), program.getSourceFiles());
	const ktMods = translateKotlinModules(kt, program, fileNames);
	addKotlinInterfaces(kt, ktMods);
	const ktAll = ktMods.map((m) => m.code).join('\n');
	assert.doesNotMatch(ktAll, /Verbose RxJS third-party doc block/);
	assert.match(ktAll, /App-owned doc comment/);
});

test('SourceLines.swift coalesces consecutive line-advancing #sourceLocation directives while preserving exact line mapping', () => {
	const src = ['export function run() {', '  const a = 1;', '  const b = 2;', '  const c = 3;', '', '  return a + b + c;', '}'].join('\n');
	const sf = ts.createSourceFile('/app/src/demo.ts', src, ts.ScriptTarget.Latest, true);
	const body = (sf.statements[0] as ts.FunctionDeclaration).body!.statements;
	const lines = new SourceLines(new Map());
	const raw = [
		`    ${lines.mark(body[0])}let a = 1`,
		`    ${lines.mark(body[1])}let b = 2`,
		`    ${lines.mark(body[2])}let c = 3`,
		`    ${lines.mark(body[3])}return a + b + c`,
	].join('\n');
	const swift = lines.swift(raw);
	// Lines 2, 3, 4 are consecutive -> only line 2 needs a #sourceLocation; line 6 skips line 5 -> emits a new #sourceLocation.
	const directives = swift.split('\n').filter((l) => l.includes('#sourceLocation(file:'));
	assert.equal(directives.length, 2, `Expected exactly 2 #sourceLocation directives (lines 2 and 6):\n${swift}`);
	assert.match(directives[0], /line: 2\)/);
	assert.match(directives[1], /line: 6\)/);
});

test('renderFastJsonSteps omits dead __first ternaries at index 0, after guaranteed non-optional fields, and on single-field optional shapes', () => {
	const src = `
		export interface SingleOpt { a?: string; }
		export interface MixedFast { opt1?: string; opt2?: string; locked: boolean; after?: string; }
		export function dump(s: SingleOpt, m: MixedFast): string {
			return JSON.stringify(s) + JSON.stringify(m);
		}
	`;
	const file = '/app/main.ts';
	const opts: ts.CompilerOptions = { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ESNext, moduleResolution: ts.ModuleResolutionKind.Bundler, strict: true, noEmit: true };
	const host = ts.createCompilerHost(opts);
	const orig = host.getSourceFile.bind(host);
	host.getSourceFile = (name, lang) => (name === file ? ts.createSourceFile(name, src, lang, true) : orig(name, lang));
	host.fileExists = (f) => f === file || ts.sys.fileExists(f);
	host.readFile = (f) => (f === file ? src : ts.sys.readFile(f));
	const program = ts.createProgram([file], opts, host);

	const sw = new SwiftTranslator(program.getTypeChecker(), new Map(), program.getSourceFiles());
	const swMods = translateModules(sw, program, [file]);
	addInterfaces(sw, swMods);
	const swCode = swMods[0].code;
	const swSingle = swCode.slice(swCode.indexOf('final class SingleOpt'), swCode.indexOf('final class MixedFast'));
	assert.doesNotMatch(swSingle, /var __first/, `SingleOpt should not declare unused __first:\n${swSingle}`);
	const swMixed = swCode.slice(swCode.indexOf('final class MixedFast'));
	assert.doesNotMatch(swMixed, /__first \? "\\"opt1\\":/, `opt1 at index 0 should not test __first:\n${swMixed}`);
	assert.match(swMixed, /out\.appendJSONLiteral\("\\"opt1\\":"\)/);
	assert.doesNotMatch(swMixed, /__first \? "\\"after\\":/, `after field following guaranteed non-optional locked should not test __first:\n${swMixed}`);
	assert.match(swMixed, /out\.appendJSONLiteral\(",\\"after\\":"\)/);

	const kt = new KotlinTranslator(program.getTypeChecker(), new Map(), program.getSourceFiles());
	const ktMods = translateKotlinModules(kt, program, [file]);
	addKotlinInterfaces(kt, ktMods);
	const ktCode = ktMods[0].code;
	const ktSingle = ktCode.slice(ktCode.indexOf('class SingleOpt'), ktCode.indexOf('class MixedFast'));
	assert.doesNotMatch(ktSingle, /var __first/, `Kotlin SingleOpt should not declare unused __first:\n${ktSingle}`);
	const ktMixed = ktCode.slice(ktCode.indexOf('class MixedFast'));
	assert.doesNotMatch(ktMixed, /if \(__first\) "\\"opt1\\":/, `Kotlin opt1 at index 0 should not test __first:\n${ktMixed}`);
	assert.doesNotMatch(ktMixed, /if \(__first\) "\\"after\\":/, `Kotlin after field following locked should not test __first:\n${ktMixed}`);
});

test('Swift warning hygiene: non-optional primitive class fields omit dead ?? ""', () => {
	const code = compileSwift(`
		export class Banner {
			title: string;
			constructor(t: string) { this.title = t; }
			label(): string { return \`hello \${this.title ?? ''}\`; }
		}
	`);
	assert.doesNotMatch(code, /self\.title \?\? ""/, `Non-optional String field should omit dead ?? "":\n${code}`);
});
