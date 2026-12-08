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
