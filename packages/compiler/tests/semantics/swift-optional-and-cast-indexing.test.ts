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
