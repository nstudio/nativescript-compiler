// JavaScript's library globals as both kits implement them. Each name is the kits' runtime class or helper of that name
// (`JS` and the global's name for the buffer and web classes, the error classes' as listed), so a backend reads these
// tables and spells the name.
import ts from 'typescript';
import { isLibDeclaration } from './ast.ts';
import type { Ledger } from './ledger.ts';
import type { StateBackend } from './states/value-states.ts';

export const TYPED_ARRAYS: readonly string[] = ['Int8Array', 'Uint8Array', 'Uint8ClampedArray', 'Int16Array', 'Uint16Array', 'Int32Array', 'Uint32Array', 'Float32Array', 'Float64Array', 'BigInt64Array', 'BigUint64Array'];

/** The library's buffer types, each the runtime's class of its name with a `JS` prefix; their constructors throw a RangeError for a length or an offset out of bounds. */
export const BUFFER_TYPES: ReadonlySet<string> = new Set(['ArrayBuffer', ...TYPED_ARRAYS, 'DataView']);

/** Built-in global constructors whose runtime class represents them when used as a value (`Object.getPrototypeOf(Map)`). */
export const BUILTIN_CONSTRUCTOR_CLASSES: Readonly<Record<string, string>> = Object.assign(Object.create(null), { Map: 'JSMap', Set: 'JSSet', RegExp: 'JSRegExp', WeakMap: 'JSWeakMap', WeakSet: 'JSWeakSet', WeakRef: 'JSWeakRef', BigInt: 'JSBigInt', Symbol: 'JSSymbol' });

/** Whether `decls` belong only to ambient `.d.ts` files including at least one TypeScript `lib.*.d.ts`. */
export function isAmbientLibDecls(decls: readonly ts.Declaration[] | undefined): boolean {
	return !!decls?.length && decls.every((d) => d.getSourceFile().isDeclarationFile) && decls.some((d) => /[\\/]lib\.[\w.]*\.d\.ts$/.test(d.getSourceFile().fileName));
}

/** Whether `e` is a built-in global identifier evaluated as a value (not called/new'd/instanceof'd/typeof'd, and not a read-only property receiver). */
export function isBuiltinValueRef(e: ts.Identifier, decl: ts.Declaration | undefined, isWrite: (n: ts.Node) => boolean): { asValue: boolean; isPropertyReceiver: boolean } {
	const p = e.parent;
	const isPropertyReceiver = ts.isPropertyAccessExpression(p) && p.expression === e && !isWrite(p);
	const asValue = !!decl && isLibDeclaration(decl) && !((ts.isCallExpression(p) || ts.isNewExpression(p)) && p.expression === e) && !(ts.isBinaryExpression(p) && p.operatorToken.kind === ts.SyntaxKind.InstanceOfKeyword && p.right === e) && !ts.isTypeOfExpression(p);
	return { asValue, isPropertyReceiver };
}

// No prototype: a name like `toString` is no error class.
export const ERRORS: Readonly<Record<string, string>> = Object.assign(Object.create(null), { Error: 'JSError', TypeError: 'JSTypeError', RangeError: 'JSRangeError', SyntaxError: 'JSSyntaxError', ReferenceError: 'JSReferenceError', EvalError: 'JSEvalError', URIError: 'JSURIError', AggregateError: 'JSAggregateError' });

/** The kit error class for an `extends Error` / `extends globalThis.Error` base name, or undefined if not a built-in error. */
export function errorClassName(baseName: string): string | undefined {
	return ERRORS[baseName.replace(/^globalThis\./, '')];
}

/** Whether `sym` is the ambient `globalThis` namespace value module. */
export function isGlobalThisSymbol(sym: ts.Symbol | undefined): boolean {
	return sym?.name === 'globalThis' && !!(sym.flags & ts.SymbolFlags.ValueModule);
}

/** The global constructor name of `new Foo(...)` or `new globalThis.Foo(...)`, or `''`. */
export function constructedGlobalName(callee: ts.Expression): string {
	return ts.isIdentifier(callee) ? callee.text : ts.isPropertyAccessExpression(callee) && ts.isIdentifier(callee.expression) && callee.expression.text === 'globalThis' ? callee.name.text : '';
}

/**
 * A library error constructor's arguments (`new TypeError(message, options)`, an error class's `super(…)`): an
 * AggregateError's errors come first; the error's cause is the options' `cause`, read only when the options give one.
 */
export function errorArguments(name: string, args: readonly ts.Expression[]): { errors?: ts.Expression; message?: ts.Expression; options?: ts.Expression } {
	const [errors, message, options] = name === 'AggregateError' ? args : [undefined, ...args];
	return { errors, message, options };
}

/** WinterTC's web classes as NativeScript's globals declare them: the runtime's class of each name with a `JS` prefix. */
const WEB_CLASSES = ['TextEncoder', 'TextDecoder', 'Crypto', 'SubtleCrypto', 'CryptoKey', 'CryptoKeyPair', 'KeyAlgorithm', 'DOMException', 'URLSearchParams'];
/** The worker API's classes, web classes of a kit that runs workers. */
const WORKER_CLASSES = ['Worker', 'MessageEvent', 'ErrorEvent', 'URL'];

/** Web API classes that have native/kit representations (as opposed to DOM-only element/node interfaces held untyped). */
export const ALL_WEB_CLASSES: ReadonlySet<string> = new Set([...WEB_CLASSES, ...WORKER_CLASSES, 'AbortController', 'AbortSignal', 'Blob', 'File', 'FormData', 'Headers', 'Request', 'Response', 'Event', 'EventTarget', 'CustomEvent', 'CloseEvent', 'WebSocket', 'ReadableStream', 'WritableStream', 'TransformStream']);

/** `name` is a web class the kit implements. */
export function isWebClass(_ledger: Ledger, name: string): boolean {
	return WEB_CLASSES.includes(name) || WORKER_CLASSES.includes(name);
}

/** The kit class name for a web or worker global class (`Worker` → `JSWorker`, `DedicatedWorkerGlobalScope` → `JSWorker`). */
export function webClassName(ledger: Ledger, name: string): string | null {
	if (name === 'DedicatedWorkerGlobalScope') return 'JSWorker';
	return isWebClass(ledger, name) ? `JS${name}` : null;
}

/** The web's option and algorithm dictionaries, plus global-object web interfaces read by key. */
export const WEB_DICTIONARIES: readonly string[] = ['TextDecoderOptions', 'Algorithm', 'HmacKeyGenParams', 'RsaKeyGenParams', 'RsaHashedKeyGenParams', 'RsaOaepParams', 'Performance', 'Storage'];

/** Globals declared in `/__shims__/globals.d.ts` whose runtime values live on `jsGlobalThis`. */
export const SHIM_GLOBAL_OBJECT_VARS: ReadonlySet<string> = new Set(['performance', 'localStorage', 'sessionStorage']);

/** Standard ES library globals the compiled runtime intentionally omits (`typeof X` is `"undefined"`). */
export const UNSUPPORTED_LIB_GLOBALS: ReadonlySet<string> = new Set(['Proxy', 'Reflect', 'eval', 'Function', 'FinalizationRegistry', 'SharedArrayBuffer', 'Atomics']);

/** Library constants whose runtime spelling is identical in both Swift and Kotlin kits. */
export const SHARED_LIB_CONSTANTS: Readonly<Record<string, string>> = {
	'Symbol.iterator': 'JSSymbol.iterator',
	'Symbol.asyncIterator': 'JSSymbol.asyncIterator',
	'Symbol.toPrimitive': 'JSSymbol.toPrimitive',
	'Symbol.toStringTag': 'JSSymbol.toStringTag',
	'Symbol.hasInstance': 'JSSymbol.hasInstance',
	'Symbol.dispose': 'JSSymbol.dispose',
	'Symbol.asyncDispose': 'JSSymbol.asyncDispose',
	'Symbol.species': 'JSSymbol.species',
	'Object.prototype': 'JSPrototypes.objectPrototype',
	...Object.fromEntries(TYPED_ARRAYS.map((t) => [`${t}.BYTES_PER_ELEMENT`, `JS${t}.BYTES_PER_ELEMENT`])),
};

const LIB_GLOBALS = new Set(['Math', 'JSON', 'Object', 'Array', 'Number', 'Promise', 'console', 'String', 'Boolean', 'Map', 'Set', 'Date', 'RegExp', 'WeakRef', 'Symbol', 'WeakMap', 'WeakSet', 'BigInt', 'Reflect']);

/** `id` names one of the library's globals itself, not a program's declaration of that name. */
export function isLibGlobal(b: Pick<StateBackend, 'resolve'>, id: ts.Identifier): boolean {
	if (!LIB_GLOBALS.has(id.text) && !BUFFER_TYPES.has(id.text)) return false;
	const decl = b.resolve(id)?.declarations?.[0];
	return !decl || decl.getSourceFile().isDeclarationFile;
}

/** Capitalized JS primitive wrapper interface name (`Boolean`, `Number`, `String`), or undefined. */
export const PRIMITIVE_WRAPPERS: ReadonlyMap<string, 'boolean' | 'number' | 'string'> = new Map([
	['Boolean', 'boolean'],
	['Number', 'number'],
	['String', 'string'],
]);

/** The standard library global name of `e` (`Number`, `globalThis.Number`, or a `Math`/`JSON` alias like `this.Math`), or null. */
export function libGlobalName(b: Pick<StateBackend, 'resolve' | 'checker'>, e: ts.Expression): string | null {
	if (ts.isIdentifier(e) && isLibGlobal(b, e)) return e.text;
	if (ts.isPropertyAccessExpression(e) && ts.isIdentifier(e.expression) && e.expression.text === 'globalThis' && (LIB_GLOBALS.has(e.name.text) || BUFFER_TYPES.has(e.name.text))) {
		const decls = b.resolve(e.expression)?.declarations ?? [];
		if (decls.every((d) => d.getSourceFile().isDeclarationFile)) return e.name.text;
	}
	const sym = b.checker.getTypeAtLocation(e).getSymbol();
	if (sym && (sym.name === 'Math' || sym.name === 'JSON') && sym.declarations?.every(isLibDeclaration)) return sym.name;
	return null;
}

/** Wraps an Error construction with options handling when an options argument is present. */
export function wrapErrorOptions(name: string, args: readonly ts.Expression[], build: (withCause: boolean) => string, apply: (built: string, options: ts.Expression) => string): string {
	const { options } = errorArguments(name, args);
	return options ? apply(build(false), options) : build(true);
}
