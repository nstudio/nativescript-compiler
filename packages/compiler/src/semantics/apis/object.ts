// `Object`'s functions.
import ts from 'typescript';
import { apiTable } from './api.ts';
import { objectCoercibleArgMayBeNullish } from '../ast.ts';

export type ObjectStatic = 'assign' | 'create' | 'defineProperties' | 'defineProperty' | 'entries' | 'freeze' | 'fromEntries' | 'getOwnPropertyDescriptor' | 'getOwnPropertyDescriptors' | 'getOwnPropertyNames' | 'getOwnPropertySymbols' | 'getPrototypeOf' | 'groupBy' | 'hasOwn' | 'is' | 'isExtensible' | 'isFrozen' | 'isSealed' | 'keys' | 'preventExtensions' | 'seal' | 'setPrototypeOf' | 'values';

export const OBJECT_STATICS = apiTable<ObjectStatic>('static', {
	assign: { arity: 2, rest: true, result: 'object' },
	create: { arity: 2, result: 'object', throws: true },
	defineProperties: { arity: 2, result: 'object', throws: true },
	defineProperty: { arity: 3, result: 'object', throws: true },
	entries: { arity: 1, result: 'object' },
	freeze: { arity: 1, result: 'object', runtime: 'jsFreeze', args: ['value'] },
	fromEntries: { arity: 1, result: 'object', runtime: 'jsObjectFromEntries', args: ['iterable'] },
	getOwnPropertyDescriptor: { arity: 2, result: 'object', throws: true },
	getOwnPropertyDescriptors: { arity: 1, result: 'object', throws: true, runtime: 'jsOwnPropertyDescriptors', args: ['any'] },
	getOwnPropertyNames: { arity: 1, result: 'object', throws: true, runtime: 'jsOwnPropertyNames', args: ['any'] },
	getOwnPropertySymbols: { arity: 1, result: 'object', throws: true, runtime: 'jsOwnPropertySymbols', args: ['any'] },
	getPrototypeOf: { arity: 1, result: 'object', throws: true, runtime: 'jsGetPrototypeOf', args: ['any'] },
	groupBy: { arity: 2, result: 'object' },
	hasOwn: { arity: 2, result: 'boolean', runtime: 'jsHasOwn', args: ['any', 'key'] },
	is: { arity: 2, result: 'boolean', runtime: 'jsSameValue', args: ['any', 'any'] },
	isExtensible: { arity: 1, result: 'boolean', runtime: 'jsIsExtensible', args: ['any'] },
	isFrozen: { arity: 1, result: 'boolean', runtime: 'jsIsFrozen', args: ['any'] },
	isSealed: { arity: 1, result: 'boolean', runtime: 'jsIsSealed', args: ['any'] },
	keys: { arity: 1, result: 'object' },
	preventExtensions: { arity: 1, result: 'object' },
	seal: { arity: 1, result: 'object' },
	setPrototypeOf: { arity: 2, result: 'object', throws: true, runtime: 'jsSetPrototypeOf', args: ['any', 'any'] },
	values: { arity: 1, result: 'object' },
});

export type ReflectStatic = 'deleteProperty' | 'get' | 'getOwnPropertyDescriptor' | 'getPrototypeOf' | 'has' | 'isExtensible' | 'ownKeys';

export const REFLECT_STATICS = apiTable<ReflectStatic>('static', {
	deleteProperty: { arity: 2, result: 'boolean', throws: true, runtime: 'jsReflectDelete', args: ['any', 'key'] },
	get: { arity: 2, result: 'any', throws: true, runtime: 'jsGet', args: ['any', 'key'] },
	getOwnPropertyDescriptor: { arity: 2, result: 'object', throws: true, runtime: 'jsOwnPropertyDescriptor', args: ['any', 'key'] },
	getPrototypeOf: { arity: 1, result: 'object', throws: true, runtime: 'jsGetPrototypeOf', args: ['any'] },
	has: { arity: 2, result: 'boolean', throws: true, runtime: 'jsReflectHas', args: ['any', 'key'] },
	isExtensible: { arity: 1, result: 'boolean', throws: true, runtime: 'jsIsExtensible', args: ['any'] },
	ownKeys: { arity: 1, result: 'object', throws: true, runtime: 'jsOwnKeys', args: ['any'] },
});

/** Emits `Object.hasOwn(o, k)` with an eager `RequireObjectCoercible(o)` guard before `ToPropertyKey(k)` when `o` may be nullish, or null otherwise. */
export function checkedObjectHasOwn(
	e: ts.CallExpression,
	checker: ts.TypeChecker,
	library: boolean,
	recvOf: (a: ts.Expression | undefined) => string,
	keyOf: (a: ts.Expression | undefined) => string,
	wrap: (recv: string, key: string) => string,
): string | null {
	if (library || !objectCoercibleArgMayBeNullish(e, checker)) return null;
	return wrap(recvOf(e.arguments[0]), keyOf(e.arguments[1]));
}

/** Validates every property descriptor in an `Object.defineProperties(target, descriptors)` call. */
export function checkDefinePropertiesDescriptors(
	target: ts.Expression,
	descriptors: ts.Expression,
	check: (target: ts.Expression, key: ts.PropertyName | undefined, descriptor: ts.Node) => void,
): void {
	if (!ts.isObjectLiteralExpression(descriptors)) {
		check(target, undefined, descriptors);
		return;
	}
	for (const p of descriptors.properties) {
		check(target, ts.isPropertyAssignment(p) && !ts.isComputedPropertyName(p.name) ? p.name : undefined, ts.isPropertyAssignment(p) ? p.initializer : p);
	}
}

/** Whether a `Record<string, V>` / index-signature type's value admits `null` and not `undefined` (so `nil`/`null` entries represent JS `null`). */
export function recordNilIsNull(checker: ts.TypeChecker, type: ts.Type): boolean {
	const val = checker.getIndexTypeOfType(checker.getNonNullableType(type), ts.IndexKind.String);
	if (!val || (val.flags & (ts.TypeFlags.Any | ts.TypeFlags.Unknown))) return false;
	const parts = val.isUnion() ? val.types : [val];
	return parts.some((u) => !!(u.flags & ts.TypeFlags.Null)) && !parts.some((u) => !!(u.flags & (ts.TypeFlags.Undefined | ts.TypeFlags.Void)));
}

/** Emits `jsObjectFromEntries(iterable, nilIsNull)` when the result record's value type is `T | null`, else null. */
export function nulledFromEntriesCall(e: ts.CallExpression, checker: ts.TypeChecker, rtFn: string, iterable: (a: ts.Expression) => string, flag: string): string | null {
	if (!e.arguments[0] || !recordNilIsNull(checker, checker.getTypeAtLocation(e))) return null;
	return `${rtFn}(${iterable(e.arguments[0])}, ${flag})`;
}
