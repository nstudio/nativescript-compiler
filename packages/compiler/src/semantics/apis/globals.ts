// The library's global functions.
import ts from 'typescript';
import { isUntyped, spelledType } from '../types.ts';
import { apiEntry, apiTable, type ApiEntry, type ApiResult, type ApiTable, type ArgForm } from './api.ts';
import type { SharedOp } from '../runtime.ts';

export type GlobalOp = 'String' | 'Number' | 'Boolean' | 'parseInt' | 'parseFloat' | 'isNaN' | 'isFinite' | 'setTimeout' | 'setInterval' | 'clearTimeout' | 'clearInterval' | 'queueMicrotask' | 'requestAnimationFrame' | 'cancelAnimationFrame' | 'unescape' | 'atob' | 'btoa' | 'encodeURIComponent' | 'encodeURI' | 'decodeURIComponent' | 'decodeURI' | 'Symbol' | 'BigInt';

interface Facts {
	args?: readonly ArgForm[];
	arity: number;
	result: ApiResult;
	throws?: true;
	runtime?: SharedOp;
	host?: true;
	declaredBy?: 'android';
}

const FACTS = {
	String: { arity: 1, result: 'string' },
	Number: { arity: 1, result: 'number', throws: true },
	Boolean: { arity: 1, result: 'boolean' },
	parseInt: { arity: 2, result: 'number', runtime: 'jsParseInt' },
	parseFloat: { arity: 1, result: 'number', runtime: 'jsParseFloat', args: ['string'] },
	isNaN: { arity: 1, result: 'boolean' },
	isFinite: { arity: 1, result: 'boolean' },
	setTimeout: { arity: 1, result: 'number', runtime: 'jsSetTimeout', host: true },
	setInterval: { arity: 1, result: 'number', runtime: 'jsSetInterval', host: true },
	clearTimeout: { arity: 0, result: 'undefined', runtime: 'jsClearTimeout', host: true },
	clearInterval: { arity: 0, result: 'undefined', runtime: 'jsClearInterval', host: true },
	queueMicrotask: { arity: 1, result: 'undefined', runtime: 'jsQueueMicrotask', args: ['callback'] },
	requestAnimationFrame: { arity: 1, result: 'number', host: true },
	cancelAnimationFrame: { arity: 1, result: 'undefined', host: true },
	unescape: { arity: 1, result: 'string', runtime: 'jsUnescape', args: ['string'] },
	atob: { arity: 1, result: 'string', throws: true, runtime: 'jsAtob', args: ['string'] },
	btoa: { arity: 1, result: 'string', throws: true, runtime: 'jsBtoa', args: ['string'] },
	encodeURIComponent: { arity: 1, result: 'string', throws: true, runtime: 'jsEncodeURIComponent', args: ['string'] },
	encodeURI: { arity: 1, result: 'string', throws: true, runtime: 'jsEncodeURI', args: ['string'] },
	decodeURIComponent: { arity: 1, result: 'string', throws: true, runtime: 'jsDecodeURIComponent', args: ['string'] },
	decodeURI: { arity: 1, result: 'string', throws: true, runtime: 'jsDecodeURI', args: ['string'] },
	Symbol: { arity: 0, result: 'symbol', runtime: 'jsSymbol' },
	BigInt: { arity: 1, result: 'bigint', throws: true },
} as const satisfies { readonly [Op in GlobalOp]: Facts };

export const GLOBALS: ApiTable<GlobalOp> = Object.freeze(Object.fromEntries((Object.keys(FACTS) as GlobalOp[]).map((op) => [op, { kind: 'global', op, ...(FACTS[op] as Facts), throws: !!(FACTS[op] as Facts).throws } satisfies ApiEntry<GlobalOp>])));

/** The global function `name`; null for one the library does not have. */
export function globalFunction(name: string): ApiEntry<GlobalOp> | null {
	return apiEntry(GLOBALS, name);
}

/** The global functions both backends call a kit function of their own name for (`setTimeout`: `jsSetTimeout`). */
export type NamedGlobal = { [Op in GlobalOp]: (typeof FACTS)[Op] extends { runtime: SharedOp } ? Op : never }[GlobalOp];

/** The kit function the global function `op` calls. */
export function globalOp(op: NamedGlobal): SharedOp {
	return FACTS[op].runtime;
}

export type SymbolStatic = 'for' | 'keyFor';

export const SYMBOL_STATICS = apiTable<SymbolStatic>('static', {
	for: { arity: 1, result: 'symbol' },
	keyFor: { arity: 1, result: 'string' },
});

/** First parameter type for a global URI function used as a value (`ids.map(encodeURIComponent)`). */
export function uriValueParamType(b: { readonly checker: ts.TypeChecker; type(t: ts.Type, at: ts.Node): string }, e: ts.Identifier): string {
	const ctx = b.checker.getContextualType(e);
	const p0 = ctx && b.checker.getNonNullableType(ctx).getCallSignatures()[0]?.getParameters()[0];
	if (p0) return b.type(b.checker.getTypeOfSymbolAtLocation(p0, e), e);
	const ownP0 = b.checker.getTypeAtLocation(e).getCallSignatures()[0]?.getParameters()[0];
	return ownP0 ? b.type(b.checker.getTypeOfSymbolAtLocation(ownP0, e), e) : 'Any?';
}

/** Whether a tagged template's tag is held untyped (including chained `tag\`a\`\`b\`` where the inner tag's native return type is untyped). */
export function isUntypedTemplateTag(b: { isAny(n: ts.Node): boolean; typeOf(n: ts.Node): string }, e: ts.TaggedTemplateExpression): boolean {
	if (b.isAny(e.tag) || isUntyped(spelledType(b.typeOf(e.tag)))) return true;
	let cur: ts.Expression = e.tag;
	while (ts.isParenthesizedExpression(cur)) cur = cur.expression;
	if (!ts.isTaggedTemplateExpression(cur)) return false;
	const inner = b.typeOf(cur.tag);
	const arrow = inner.lastIndexOf('->');
	return arrow >= 0 ? isUntyped(spelledType(inner.slice(arrow + 2).trim())) : isUntyped(spelledType(inner));
}

/** Formats the argument list of a typed tagged template call (`[site, ...values]`, packing rest args). */
export function taggedTemplateArgs(
	b: {
		readonly checker: ts.TypeChecker;
		type(t: ts.Type, at: ts.Node): string;
		typeOf(n: ts.Node): string;
		expr(e: ts.Expression): string;
		coerce(e: ts.Expression, want: string): string;
		packed(values: readonly ts.Expression[], restType: string): string;
	},
	e: ts.TaggedTemplateExpression,
	site: string,
	values: readonly ts.Expression[],
): string[] {
	const params = b.checker.getResolvedSignature(e)?.getParameters() ?? [];
	const restAt = params.findIndex((p) => p.valueDeclaration && ts.isParameter(p.valueDeclaration) && !!p.valueDeclaration.dotDotDotToken);
	const restType = () => b.typeOf((params[restAt].valueDeclaration as ts.ParameterDeclaration).name);
	const args = [site];
	for (let k = 0; k < values.length; k++) {
		if (restAt >= 0 && k + 1 >= restAt) {
			args.push(b.packed(values.slice(k), restType()));
			break;
		}
		const p = params[k + 1];
		args.push(p ? b.coerce(values[k], b.type(b.checker.getTypeOfSymbolAtLocation(p, e), e)) : b.expr(values[k]));
	}
	if (restAt > values.length) args.push(`${restType()}()`);
	return args;
}
