// The string methods given a RegExp (`s.replace(/a/g, …)`), which the backends spell apart from the others.
import ts from 'typescript';
import { apiEntry, apiTable, type ApiEntry } from './api.ts';

export type RegExpStringMethod = 'match' | 'matchAll' | 'replace' | 'replaceAll' | 'search' | 'split';

export const REGEXP_STRING_METHODS = apiTable<RegExpStringMethod>('method', {
	match: { arity: 1, result: 'object' },
	// A regexp without the global flag: a TypeError.
	matchAll: { arity: 1, result: 'object', throws: true },
	replace: { arity: 2, result: 'string' },
	replaceAll: { arity: 2, result: 'string', throws: true },
	search: { arity: 1, result: 'number' },
	split: { arity: 2, result: 'object' },
});

/** `string.<name>(regexp, …)`; null for one the kits do not take a RegExp for. */
export function regexpStringMember(name: string): ApiEntry<RegExpStringMethod> | null {
	return apiEntry(REGEXP_STRING_METHODS, name);
}

/** True when `e` is a direct `RegExp.lastIndex` property access (not optional-chained). */
export function isRegExpLastIndex(e: ts.Expression, typeOf: (n: ts.Node) => string): e is ts.PropertyAccessExpression {
	return ts.isPropertyAccessExpression(e) && !e.questionDotToken && e.name.text === 'lastIndex' && typeOf(e.expression) === 'JSRegExp';
}

/** True when `left = right` writes a non-number value to `RegExp.lastIndex` (which must preserve the raw value lazily via `jsSet`). */
export function isRegExpLastIndexWrite(left: ts.Expression, right: ts.Expression, typeOf: (n: ts.Node) => string): boolean {
	return isRegExpLastIndex(left, typeOf) && typeOf(right) !== 'Double';
}
