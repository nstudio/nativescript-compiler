// Unit tests for core semantics improvements and the @nstudio/nativescript-compiler-effect-ui adapter transform.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import ts from 'typescript';
import { nonIdentifierShapeType } from '../../src/semantics/shapes.ts';
import { ProgramFacts } from '../../src/semantics/facts.ts';
import { FIRST_PARTY_ADAPTERS } from '../../src/adapters/first-party.ts';
import { useCore } from '../../../effect-ui/core-api.ts';
import { transformEffectSource } from '../../../effect-ui/transform.ts';
import { Translator as SwiftTranslator } from '../../src/swift/translator.ts';
import { Translator as KotlinTranslator } from '../../src/kotlin/translator.ts';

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

test('transformEffectSource types NSObject.mason_addEventListener in masonkit common.js/common.ts', () => {
	const src = `
		export class ViewBase {
			_view: any;
			reg(arg: string, cb: any) {
				const id = this._view.mason_addEventListener(arg, (event: any) => cb(event));
				this._view.mason_removeEventListenerId(arg, id);
			}
		}
	`;
	const out = transformEffectSource(src, '/node_modules/@triniwiz/nativescript-masonkit/common.js');
	assert.ok(out.includes('interface NSObject { mason_addEventListener('));
	assert.ok(out.includes('(this._view as NSObject).mason_addEventListener('));
	assert.ok(out.includes('(this._view as NSObject).mason_removeEventListenerId('));
});

function translateWithLib(code: string, extraLib = '') {
	const fileName = '/test.ts';
	const prog = ts.createProgram(
		[fileName],
		{ target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ESNext, strict: true },
		(() => {
			const host = ts.createCompilerHost({ target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ESNext, strict: true });
			const origGet = host.getSourceFile.bind(host);
			const origExists = host.fileExists.bind(host);
			const origRead = host.readFile.bind(host);
			const full = extraLib ? `${extraLib}\n${code}` : code;
			host.getSourceFile = (name, lang) => (name === fileName ? ts.createSourceFile(name, full, lang, true) : origGet(name, lang));
			host.fileExists = (name) => name === fileName || origExists(name);
			host.readFile = (name) => (name === fileName ? full : origRead(name));
			return host;
		})(),
	);
	const sf = prog.getSourceFile(fileName)!;
	const checker = prog.getTypeChecker();
	const st = new SwiftTranslator(checker, new Map(), [sf]);
	const swiftCode = st.module(sf).code;
	const swift = [swiftCode, ...[...st.interfaces.values()].map((i) => i.code()), st.shapesCode()].join('\n');
	const kt = new KotlinTranslator(checker, new Map(), [sf]);
	const kotlinCode = kt.module(sf).code;
	const kotlin = [kotlinCode, ...[...kt.interfaces.values()].map((i) => i.code()), kt.shapesCode()].join('\n');
	return { swift, kotlin };
}

test('Issue #29: Kotlin JSViewing setter adapts function-typed fields via jsAdapt', () => {
	const { kotlin } = translateWithLib(`
		export interface MsgEvent { data: string }
		export interface PortLike { onmessage?: (ev: MsgEvent) => void }
		export function wire(port: unknown) {
			const p = port as PortLike;
			p.onmessage = (ev) => { console.log(ev.data); };
		}
	`);
	assert.ok(kotlin.includes('jsAdapt1<'), 'JSViewing setter should adapt function-typed field via jsAdapt1');
	assert.ok(!kotlin.includes('__r.jsSet("onmessage", jsBox(value))'), 'JSViewing setter must not bypass jsAdapt for function-typed fields');
});

test('Issue #30: Kotlin fromJS does not fabricate empty JSArray for non-array objects', () => {
	const { kotlin } = translateWithLib(`
		export interface Shape { arrField: number[] }
		export function makeShape(): Shape { return { arrField: [1, 2] }; }
		export function readArr(x: unknown): number[] { return (x as Shape).arrField; }
	`);
	assert.ok(kotlin.includes('if (__v is JSArray<*> || (__v != null && __v.javaClass.isArray))'), 'fromJS must guard array field reads against non-array values');
	assert.ok(!kotlin.includes('arrField = jsArrayFrom(jsField(o, "arrField"))'), 'fromJS must not unconditionally fabricate empty JSArray');
});

test('Issue #31 & Swift useSpan: JSArray asserted or narrowed to tuple extracts elements instead of force-casting', () => {
	const { swift, kotlin } = translateWithLib(`
		export interface Span { spanId: string }
		export function unpack(args: unknown[]): [number, Uint8Array | undefined] {
			const [command, payload] = args as [number, Uint8Array | undefined];
			return [command, payload];
		}
		export const useSpan: {
			<A>(name: string, evaluate: (span: Span) => A): A;
			<A>(name: string, options: any, evaluate: (span: Span) => A): A;
		} = <A>(
			name: string,
			...args: [evaluate: (span: Span) => A] | [options: any, evaluate: (span: Span) => A]
		): A => {
			const options = args.length === 1 ? undefined : args[0];
			const evaluate: (span: Span) => A = args[args.length - 1];
			return evaluate({ spanId: String(options ?? name) });
		};
	`);
	assert.ok(!kotlin.includes('jsAs<Pair<'), 'Kotlin must not emit jsAs<Pair<...>> for JSArray asserted to 2-tuple');
	assert.ok(kotlin.includes('.element(0.0)') && kotlin.includes('.element(1.0)'), 'Kotlin should extract tuple elements via .element()');
	assert.ok(!swift.includes('args as! ('), 'Swift must not force-cast narrowed JSArray to a Swift tuple');
});
