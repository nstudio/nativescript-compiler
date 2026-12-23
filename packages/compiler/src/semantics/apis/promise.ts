// `Promise`'s functions. A combinator given what it cannot iterate rejects rather than throws.
import ts from 'typescript';
import { apiEntry, apiTable, type ApiEntry } from './api.ts';

export type PromiseStatic = 'all' | 'allSettled' | 'any' | 'race' | 'reject' | 'resolve' | 'withResolvers';

export const PROMISE_STATICS = apiTable<PromiseStatic>('static', {
	all: { arity: 1, result: 'object' },
	allSettled: { arity: 1, result: 'object' },
	any: { arity: 1, result: 'object' },
	race: { arity: 1, result: 'object' },
	reject: { arity: 1, result: 'object' },
	resolve: { arity: 1, result: 'object' },
	withResolvers: { arity: 0, result: 'object' },
});

export type PromiseMethod = 'cancel' | 'catch' | 'finally' | 'then';

export const PROMISE_METHODS = apiTable<PromiseMethod>('method', {
	// @nativescript/core's AnimationPromise's.
	cancel: { arity: 0, result: 'undefined', host: true },
	catch: { arity: 1, result: 'object' },
	finally: { arity: 1, result: 'object' },
	then: { arity: 2, result: 'object' },
});

/** `promise.<name>(…)`; null for a method promises do not have. */
export function promiseMember(name: string): ApiEntry<PromiseMethod> | null {
	return apiEntry(PROMISE_METHODS, name);
}

/** Filters a `Promise.prototype.{then,catch,finally}` argument: per ES spec, statically non-callable values are ignored as `undefined`. */
export function promiseHandlerArg(x: ts.Expression | undefined, checker: ts.TypeChecker, isAny: (e: ts.Expression) => boolean): ts.Expression | undefined {
	if (!x) return undefined;
	if (ts.isArrowFunction(x) || ts.isFunctionExpression(x) || isAny(x)) return x;
	const t = checker.getNonNullableType(checker.getTypeAtLocation(x));
	if (t.getCallSignatures().length || (t.isUnion() && t.types.some((u) => u.getCallSignatures().length))) return x;
	return undefined;
}

/** Filters both handler arguments `(onFulfilled, onRejected)` of a `Promise` method call. */
export function promiseArgs(b: { checker: ts.TypeChecker; isAny(e: ts.Expression): boolean }, e: ts.CallExpression): [ts.Expression | undefined, ts.Expression | undefined] {
	return [promiseHandlerArg(e.arguments[0], b.checker, (x) => b.isAny(x)), promiseHandlerArg(e.arguments[1], b.checker, (x) => b.isAny(x))];
}
