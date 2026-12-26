import test from 'node:test';
import assert from 'node:assert/strict';
import ts from 'typescript';
import { Translator as SwiftTranslator } from '../../src/swift/translator.ts';
import { translateModules, addInterfaces } from '../../src/swift/app-modules.ts';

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
