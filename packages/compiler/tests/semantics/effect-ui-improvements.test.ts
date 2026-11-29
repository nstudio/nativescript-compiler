// Unit tests for core semantics improvements and the @nstudio/nativescript-compiler-effect-ui adapter transform.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import ts from 'typescript';
import { nonIdentifierShapeType } from '../../src/semantics/shapes.ts';
import { ProgramFacts } from '../../src/semantics/facts.ts';
import { FIRST_PARTY_ADAPTERS } from '../../src/adapters/first-party.ts';
import { useCore } from '../../../effect-ui/core-api.ts';
import { transformEffectSource } from '../../../effect-ui/transform.ts';

useCore({ ts } as never);

function typeCheck(code: string) {
	const fileName = '/test.ts';
	const host = ts.createCompilerHost({ target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ESNext, strict: true, noLib: true });
	const origGetSourceFile = host.getSourceFile.bind(host);
	host.getSourceFile = (name, lang) => (name === fileName ? ts.createSourceFile(name, code, lang, true) : origGetSourceFile(name, lang));
	host.fileExists = (name) => name === fileName;
	host.readFile = (name) => (name === fileName ? code : undefined);
	const program = ts.createProgram([fileName], { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ESNext, strict: true, noLib: true }, host);
	const sf = program.getSourceFile(fileName)!;
	return { program, checker: program.getTypeChecker(), sf };
}

test('nonIdentifierShapeType classifies branded prototype literals as JSObject and non-literals as Any?', () => {
	const { checker, sf } = typeCheck(`
		export const proto = {
			"~run"() { return this; },
			pipe() { return this; }
		};
		export interface Branded { "~tag": string; value: number }
		export declare const branded: Branded;
		export const plain = { a: 1, b: 2 };
	`);
	const vars = sf.statements.filter(ts.isVariableStatement).flatMap((s) => s.declarationList.declarations);
	const protoDecl = vars.find((d) => ts.isIdentifier(d.name) && d.name.text === 'proto')!;
	const brandedDecl = vars.find((d) => ts.isIdentifier(d.name) && d.name.text === 'branded')!;
	const plainDecl = vars.find((d) => ts.isIdentifier(d.name) && d.name.text === 'plain')!;

	assert.equal(nonIdentifierShapeType(checker.getTypeAtLocation(protoDecl.initializer!), protoDecl.initializer!), 'JSObject');
	assert.equal(nonIdentifierShapeType(checker.getTypeAtLocation(protoDecl.name), protoDecl.name), 'Any?');
	assert.equal(nonIdentifierShapeType(checker.getTypeAtLocation(brandedDecl.name), brandedDecl.name), 'Any?');
	assert.equal(nonIdentifierShapeType(checker.getTypeAtLocation(plainDecl.initializer!), plainDecl.initializer!), null);
});

test('ProgramFacts.functionObjectFields detects local const functions invoked with .call() or mutated with properties', () => {
	const { checker, sf } = typeCheck(`
		export function dispatch(op: any, sym: string) {
			const all = op.contAll as ((this: any, x: string) => void) | undefined;
			if (all) all.call(op, sym);
			const cont = () => 1;
			(cont as any)[sym] = cont;
			const plain = () => 2;
			return plain();
		}
	`);
	const facts = ProgramFacts.of(checker, [sf], { library: null, pluginFiles: new Set() });
	const fnObj = facts.functionObjectFields();
	const names = new Set([...fnObj].map((d) => (ts.isVariableDeclaration(d) && ts.isIdentifier(d.name) ? d.name.text : '')));
	assert.ok(names.has('all'), 'expected `all` invoked via `.call()` to be tracked as a function object');
	assert.ok(names.has('cont'), 'expected `cont` mutated via element assignment to be tracked as a function object');
	assert.ok(!names.has('plain'), 'plain function call should not be tracked as a function object');
});

test('first-party adapter registry registers @nstudio/nativescript-compiler-effect-ui', () => {
	const entry = FIRST_PARTY_ADAPTERS['effect-ui'];
	assert.ok(entry, 'effect-ui adapter should be registered');
	assert.equal(entry.package, '@nstudio/nativescript-compiler-effect-ui');
	assert.ok(entry.markers.includes('@effect/ui'));
	assert.ok(entry.markers.includes('@nstudio/nativescript-effect-ui'));
});

test('transformEffectSource lowers Context.Service / Command.Service / Data.TaggedError classes cleanly', () => {
	const serviceSrc = `
		export class Counter extends Context.Service<Counter, { count: number }>()("app/Counter") {
			static readonly initial = 0;
			static make() { return { count: this.initial }; }
		}
	`;
	const loweredService = transformEffectSource(serviceSrc, '/app/src/counter.ts');
	assert.ok(loweredService.includes('export interface Counter'), 'should emit nominal interface for Service');
	assert.ok(loweredService.includes('export const Counter ='), 'should emit const singleton for Service');
	assert.ok(!loweredService.includes('class Counter extends Context.Service'), 'should remove dynamic extends call');

	const errorSrc = `
		export class NotFound extends Data.TaggedError("NotFound")<{ readonly id: string }> {}
	`;
	const loweredError = transformEffectSource(errorSrc, '/app/src/errors.ts');
	assert.ok(!loweredError.includes('extends Data.TaggedError('), 'should lower Data.TaggedError call heritage');
	assert.ok(loweredError.includes('readonly _tag = "NotFound"'), 'should materialize _tag field');
});

test('transformEffectSource rewrites dynamic @nativescript/core imports in nativescript-effect-ui to static imports', () => {
	const src = `
		export function boot() {
			void import('@nativescript/core').then(({ Application, Utils }) => {
				console.log(Application, Utils);
			});
		}
	`;
	const out = transformEffectSource(src, '/node_modules/@nstudio/nativescript-effect-ui/src/host.ts');
	assert.ok(out.startsWith("import { Application, Utils } from '@nativescript/core';"));
	assert.ok(!out.includes("import('@nativescript/core')"));
});
