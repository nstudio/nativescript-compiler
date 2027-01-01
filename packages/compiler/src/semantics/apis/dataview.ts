// DataView.prototype.get*/set* and TypedArray.prototype.set argument coercions shared by Swift and Kotlin.
import ts from 'typescript';
import { optionalBufferArgKind, undefinedLiteral } from '../lang.ts';

const DATAVIEW_GET_ONE = new Set(['getInt8', 'getUint8']);
const DATAVIEW_GET_TWO = new Set(['getInt16', 'getUint16', 'getInt32', 'getUint32', 'getFloat32', 'getFloat64', 'getBigInt64', 'getBigUint64']);
const DATAVIEW_SET_TWO = new Set(['setInt8', 'setUint8']);
const DATAVIEW_SET_THREE = new Set(['setInt16', 'setUint16', 'setInt32', 'setUint32', 'setFloat32', 'setFloat64', 'setBigInt64', 'setBigUint64']);

export interface DataViewOps {
	toNumber(e: ts.Expression): string;
	toBool(e: ts.Expression): string;
	coerceAny(e: ts.Expression): string;
	typeOf(e: ts.Expression): string;
	expr(e: ts.Expression): string;
	nullLit: string;
	zero: string;
	boolType: string;
}

/** Lower `view.get*(byteOffset, littleEndian?)` / `view.set*(byteOffset, value, littleEndian?)` with JavaScript ToIndex/ToNumber/ToBoolean coercions. */
export function dataViewMethodCall(receiver: string, method: string, args: readonly ts.Expression[], ops: DataViewOps): string | null {
	const isGet1 = DATAVIEW_GET_ONE.has(method);
	const isGet2 = DATAVIEW_GET_TWO.has(method);
	const isSet2 = DATAVIEW_SET_TWO.has(method);
	const isSet3 = DATAVIEW_SET_THREE.has(method);
	if (!isGet1 && !isGet2 && !isSet2 && !isSet3) return null;
	if (args.some(ts.isSpreadElement)) return null;
	const num = (a: ts.Expression | undefined): string => {
		if (!a || undefinedLiteral(a)) return ops.zero;
		if (ts.skipOuterExpressions(a).kind === ts.SyntaxKind.NullKeyword) return ops.zero;
		return ops.typeOf(a) === 'Double' ? ops.expr(a) : ops.toNumber(a);
	};
	const offset = num(args[0]);
	const toLittleEndian = (a: ts.Expression | undefined): string | null => {
		if (!a) return null;
		if (undefinedLiteral(a)) return ops.nullLit;
		const t = ops.typeOf(a).replace(/[?!]$/, '');
		return t === ops.boolType ? ops.expr(a) : ops.toBool(a);
	};
	if (isGet1) return `${receiver}.${method}(${offset})`;
	if (isGet2) {
		const le = toLittleEndian(args[1]);
		return `${receiver}.${method}(${le ? `${offset}, ${le}` : offset})`;
	}
	const isBig = method === 'setBigInt64' || method === 'setBigUint64';
	const valArg = args[1];
	const val = !valArg || undefinedLiteral(valArg)
		? isBig
			? ops.nullLit
			: ops.zero
		: isBig
			? ops.typeOf(valArg).replace(/[?!]$/, '') === 'JSBigInt'
				? ops.expr(valArg)
				: ops.coerceAny(valArg)
			: ts.skipOuterExpressions(valArg).kind === ts.SyntaxKind.NullKeyword
				? ops.zero
				: ops.typeOf(valArg) === 'Double'
					? ops.expr(valArg)
					: ops.coerceAny(valArg);
	if (isSet2) return `${receiver}.${method}(${offset}, ${val})`;
	const le = toLittleEndian(args[2]);
	return `${receiver}.${method}(${le ? `${offset}, ${val}, ${le}` : `${offset}, ${val}`})`;
}

/** Lower `typedArray.set(source, offset?)` when `offset` is non-number or `source` needs untyped overload selection. */
export function typedArraySetCall(
	receiver: string,
	typedArrayType: string,
	args: readonly ts.Expression[],
	ops: {
		toNumber(e: ts.Expression): string;
		coerceAny(e: ts.Expression): string;
		typeOf(e: ts.Expression): string;
		expr(e: ts.Expression): string;
		nullLit: string;
		zero: string;
		isTypedArray(t: string): boolean;
	},
): string | null {
	if (args.length < 1 || args.length > 2 || args.some(ts.isSpreadElement)) return null;
	const src = args[0];
	const off = args[1];
	const el = typedArrayType.startsWith('JSBig') ? 'JSBigInt' : 'Double';
	const srcT = ops.typeOf(src).replace(/[?!]$/, '');
	const offT = off ? ops.typeOf(off).replace(/[?!]$/, '') : null;
	const srcDirect = srcT === `JSArray<${el}>` || ops.isTypedArray(srcT);
	const offDirect = !off || offT === 'Double';
	if (srcDirect && offDirect) return null;
	const srcCode = srcDirect ? ops.expr(src) : ops.coerceAny(src);
	if (!off) return `${receiver}.set(${srcCode})`;
	const offCode = undefinedLiteral(off) ? ops.nullLit : ts.skipOuterExpressions(off).kind === ts.SyntaxKind.NullKeyword ? ops.zero : offT === 'Double' ? ops.expr(off) : ops.toNumber(off);
	return `${receiver}.set(${srcCode}, ${offCode})`;
}

import { isUntyped, spelledType } from '../types.ts';

export interface BufferSyntax {
	nullLit: string;
	zero: string;
	boolType: string;
	voidType: string;
	neverType: string;
	jsCallMethod: string;
	jsToNumberThrowing: string;
	isTypedArray(t: string): boolean;
	stringLit(s: string): string;
	wrapCall(call: string): string;
}

/** Lower DataView.prototype getters/setters, TypedArray.prototype.set, or TypedArray mismatched-return reduce/reduceRight. */
export function bufferMethodCall(
	b: {
		toNumber(e: ts.Expression): string;
		cond(e: ts.Expression): string;
		coerce(e: ts.Expression, t: string): string;
		typeOf(e: ts.Expression): string;
		expr(e: ts.Expression): string;
		returnTypeOf(fn: ts.FunctionLikeDeclaration): string;
		fromAnyCode(code: string, target: string, unchecked?: boolean): string;
	},
	receiver: () => string,
	receiverType: string,
	method: string,
	callExpr: ts.CallExpression,
	syntax: BufferSyntax,
): string | null {
	if (receiverType !== 'JSDataView' && !syntax.isTypedArray(receiverType)) return null;
	const args = callExpr.arguments;
	const ops: DataViewOps & { isTypedArray: (t: string) => boolean } = {
		toNumber: (x) => syntax.wrapCall(`${syntax.jsToNumberThrowing}(${b.coerce(x, 'Any?')})`),
		toBool: (x) => b.cond(x),
		coerceAny: (x) => b.coerce(x, 'Any?'),
		typeOf: (x) => b.typeOf(x),
		expr: (x) => b.expr(x),
		nullLit: syntax.nullLit,
		zero: syntax.zero,
		boolType: syntax.boolType,
		isTypedArray: syntax.isTypedArray,
	};
	if (receiverType === 'JSDataView') return dataViewMethodCall(receiver(), method, args, ops);
	if (method === 'set') return typedArraySetCall(receiver(), receiverType, args, ops);
	const idxArg = (x: ts.Expression) => {
		switch (optionalBufferArgKind(x, (n) => b.typeOf(n))) {
			case 'zero': return syntax.zero;
			case 'omitted': return syntax.nullLit;
			case 'double': return b.expr(x);
			default: return ops.toNumber(x);
		}
	};
	const needsOptionalIdx = (xs: readonly ts.Expression[]) =>
		xs.some((x) => {
			const k = optionalBufferArgKind(x, (n) => b.typeOf(n));
			return k === 'zero' || k === 'omitted' || k === 'untyped' || (k === 'number' && b.typeOf(x).replace(/[?!]$/, '') !== 'Double');
		});
	if ((method === 'slice' || method === 'subarray') && !args.some(ts.isSpreadElement) && needsOptionalIdx(args.slice(0, 2))) {
		return syntax.wrapCall(`${receiver()}.${method}(${args.slice(0, 2).map(idxArg).join(', ')})`);
	}
	if (method === 'copyWithin' && !args.some(ts.isSpreadElement) && needsOptionalIdx(args.slice(0, 3))) {
		const targetArg = !args[0] || undefinedLiteral(args[0]) ? syntax.zero : idxArg(args[0]);
		const restArgs = args.slice(1, 3).map(idxArg);
		return syntax.wrapCall(`${receiver()}.copyWithin(${[targetArg, ...restArgs].join(', ')})`);
	}
	if (method === 'fill' && args.length >= 2 && !args.some(ts.isSpreadElement) && needsOptionalIdx(args.slice(1, 3))) {
		const isBig = receiverType.startsWith('JSBig');
		const val0 = args[0];
		const fillVal = isBig ? (b.typeOf(val0).replace(/[?!]$/, '') === 'JSBigInt' ? b.expr(val0) : b.coerce(val0, 'Any?')) : b.typeOf(val0) === 'Double' ? b.expr(val0) : ops.toNumber(val0);
		return syntax.wrapCall(`${receiver()}.fill(${[fillVal, ...args.slice(1, 3).map(idxArg)].join(', ')})`);
	}
	if (method === 'join' && args.length === 1 && !ts.isSpreadElement(args[0])) {
		if (undefinedLiteral(args[0])) return `${receiver()}.join()`;
		if (b.typeOf(args[0]) !== 'String') {
			const call = syntax.wrapCall(`${syntax.jsCallMethod}(${receiver()}, "join", ${b.coerce(args[0], 'Any?')})`);
			return b.fromAnyCode(call, 'String', true);
		}
	}
	if (method === 'toSorted' && args.length >= 1 && !ts.isSpreadElement(args[0])) {
		if (undefinedLiteral(args[0])) return `${receiver()}.toSorted()`;
		if (isUntyped(spelledType(b.typeOf(args[0]))) || ts.skipOuterExpressions(args[0]).kind === ts.SyntaxKind.NullKeyword) {
			const call = syntax.wrapCall(`${syntax.jsCallMethod}(${receiver()}, "toSorted", ${b.coerce(args[0], 'Any?')})`);
			const resT = b.typeOf(callExpr);
			return isUntyped(spelledType(resT)) ? call : b.fromAnyCode(call, resT, true);
		}
	}
	if ((method === 'indexOf' || method === 'lastIndexOf' || method === 'includes') && args.length >= 2 && !args.some(ts.isSpreadElement)) {
		const fromT = b.typeOf(args[1]).replace(/[?!]$/, '');
		const fromKind = optionalBufferArgKind(args[1], (n) => b.typeOf(n));
		if ((method === 'lastIndexOf' && (fromKind === 'zero' || fromKind === 'omitted')) || fromKind === 'untyped' || (fromKind === 'number' && !['Double', 'Bool', 'Boolean', 'String'].includes(fromT))) {
			const call = syntax.wrapCall(`${syntax.jsCallMethod}(${receiver()}, ${syntax.stringLit(method)}, ${b.coerce(args[0], 'Any?')}, ${b.coerce(args[1], 'Any?')})`);
			const resT = b.typeOf(callExpr);
			return isUntyped(spelledType(resT)) ? call : b.fromAnyCode(call, resT, true);
		}
	}
	if (method === 'toLocaleString' && !args.some(ts.isSpreadElement)) {
		return syntax.wrapCall(`${receiver()}.toLocaleString(${args.slice(0, 2).map((x) => b.coerce(x, 'Any?')).join(', ')})`);
	}
	if (typedArrayMismatchedReduce(receiverType, method, args, (fn) => b.returnTypeOf(fn), syntax.voidType, syntax.neverType)) {
		const call = syntax.wrapCall(`${syntax.jsCallMethod}(${receiver()}, ${syntax.stringLit(method)}, ${b.coerce(args[0], 'Any?')})`);
		const resT = b.typeOf(callExpr);
		const el = receiverType.startsWith('JSBig') ? 'JSBigInt' : 'Double';
		return isUntyped(spelledType(resT)) || resT.replace(/[?!]$/, '') === el ? call : b.fromAnyCode(call, resT, true);
	}
	return null;
}

/** Whether `typedArray.reduce(cb)` / `reduceRight(cb)` (with no initial value) has a literal callback returning a type incompatible with the typed array's element type. */
export function typedArrayMismatchedReduce(typedArrayType: string, method: string, args: readonly ts.Expression[], returnTypeOf: (fn: ts.FunctionLikeDeclaration) => string, voidType: string, neverType: string): boolean {
	if ((method !== 'reduce' && method !== 'reduceRight') || args.length !== 1) return false;
	const cb = args[0];
	if (!ts.isArrowFunction(cb) && !ts.isFunctionExpression(cb)) return false;
	const el = typedArrayType.startsWith('JSBig') ? 'JSBigInt' : 'Double';
	const cbRet = returnTypeOf(cb);
	return cbRet !== voidType && cbRet !== neverType && cbRet.replace(/[?!]$/, '') !== el;
}

/** Whether writing/passing `rhsType` into a TypedArray (`JSBig*Array` or numeric) needs a throwing runtime coercion (`jsToBigIntElement` or `jsToNumberThrowing`). */
export function typedArrayValueCoercion(typedArrayType: string, rhsType: string): 'bigint' | 'number' | null {
	const isBig = typedArrayType.startsWith('JSBig') || typedArrayType.startsWith('Big');
	if (isBig) return rhsType === 'JSBigInt' ? null : 'bigint';
	const base = rhsType.replace(/[?!]$/, '');
	if (base === 'Double' || base === 'Bool' || base === 'Boolean' || base === 'String') return null;
	return 'number';
}

/** Lower one argument of `TypedArray.of(...)` with throwing BigInt/Number coercion where needed. */
export function typedArrayOfArg(
	b: { typeOf(n: ts.Expression): string; coerce(n: ts.Expression, t: string): string },
	owner: string,
	x: ts.Expression,
	fallback: (n: ts.Expression) => string,
	bigInt: (code: string) => string,
	number: (code: string) => string,
): string {
	const kind = typedArrayValueCoercion(owner, b.typeOf(x));
	if (kind === 'bigint') return bigInt(b.coerce(x, 'Any?'));
	if (kind === 'number') return number(b.coerce(x, 'Any?'));
	return fallback(x);
}

/** Lower the RHS of a TypedArray numeric element assignment (`arr[i] = right`), or null when the default store suffices. */
export function typedArrayElementRhs(
	taType: string,
	rhsType: string,
	storeAny: () => string,
	bigInt: (code: string) => string,
	number: (code: string) => string,
): string | null {
	const kind = typedArrayValueCoercion(taType, rhsType);
	if (kind === 'bigint') return bigInt(storeAny());
	if (kind === 'number') return number(storeAny());
	return null;
}

/** Lower `arr.indexOf/lastIndexOf/includes(x, fromIndex)` via `jsCallMethod` when `fromIndex` runs a conversion, so `length === 0` returns before `ToInteger(fromIndex)`. */
export function arrayDynamicSearchCall(
	b: { coerce(e: ts.Expression, t: string): string; typeOf(e: ts.Expression): string; fromAnyCode(code: string, target: string, unchecked?: boolean): string },
	recv: string,
	name: string,
	e: ts.CallExpression,
	runsConversion: boolean,
	syntax: { jsCallMethod: string; stringLit(s: string): string; wrapCall(c: string): string },
): string | null {
	if (e.arguments.length < 2 || e.arguments.some(ts.isSpreadElement) || !runsConversion) return null;
	const call = syntax.wrapCall(`${syntax.jsCallMethod}(${recv}, ${syntax.stringLit(name)}, ${b.coerce(e.arguments[0], 'Any?')}, ${b.coerce(e.arguments[1], 'Any?')})`);
	const resT = b.typeOf(e);
	return isUntyped(spelledType(resT)) ? call : b.fromAnyCode(call, resT, true);
}

/** Lower `arr.fill(val, start?, end?)` or `arr.slice(start?, end?)` with JS optional index coercions. */
export function arrayFillOrSliceCall(
	b: { typeOf(n: ts.Expression): string; expr(n: ts.Expression): string; toNumber(n: ts.Expression): string; coerce(n: ts.Expression, t: string): string },
	name: 'fill' | 'slice',
	recv: string,
	e: ts.CallExpression,
	runsConversion: (x: ts.Expression) => boolean,
	fillFirst: () => string,
	spreadIdx: (x: ts.Expression) => string,
	syntax: { untyped(code: string): string; throwingNumber(code: string): string; zero: string; nullLit: string },
): string {
	const idx = (x: ts.Expression) => (ts.isSpreadElement(x) ? spreadIdx(x) : optionalIndexArg(b, x, runsConversion(x), syntax));
	return name === 'fill' ? `${recv}.fill(${[fillFirst(), ...e.arguments.slice(1).map(idx)].join(', ')})` : `${recv}.slice(${e.arguments.map(idx).join(', ')})`;
}

/** Lower an optional index argument (`start`/`end` of `Array.prototype.fill`/`slice`) preserving `undefined` as omitted and `null` as `0`. */
export function optionalIndexArg(
	b: { typeOf(n: ts.Expression): string; expr(n: ts.Expression): string; toNumber(n: ts.Expression): string; coerce(n: ts.Expression, t: string): string },
	x: ts.Expression,
	runsConversion: boolean,
	syntax: { untyped(code: string): string; throwingNumber(code: string): string; zero: string; nullLit: string },
): string {
	switch (optionalBufferArgKind(x, (n) => b.typeOf(n))) {
		case 'zero':
			return syntax.zero;
		case 'omitted':
			return syntax.nullLit;
		case 'double':
			return b.expr(x);
		case 'untyped':
			return syntax.untyped(b.expr(x));
		default:
			return runsConversion ? syntax.throwingNumber(b.coerce(x, 'Any?')) : b.toNumber(x);
	}
}

/** Whether a `new Map(src)` / `new Set(src)` argument is statically empty (`null`/`undefined`), needs dynamic runtime iteration (`jsMapEntries`/`jsCollectionSource`), or can use the typed iterable path. */
export function collectionArgKind(src: ts.Expression, checker: ts.TypeChecker, isMap: boolean): 'empty' | 'dynamic' | 'typed' {
	const bare = ts.skipOuterExpressions(src);
	if (bare.kind === ts.SyntaxKind.NullKeyword || undefinedLiteral(bare)) return 'empty';
	const t = checker.getTypeAtLocation(src);
	const emptyMask = ts.TypeFlags.Null | ts.TypeFlags.Undefined | ts.TypeFlags.Void | ts.TypeFlags.Never;
	if ((t.flags & emptyMask) !== 0 && !(t.flags & ~(emptyMask))) return 'empty';
	if (t.isUnion() && t.types.every((u) => (u.flags & emptyMask) !== 0)) return 'empty';
	if (t.flags & (ts.TypeFlags.Any | ts.TypeFlags.Unknown)) return 'dynamic';
	if (ts.isArrayLiteralExpression(bare)) return 'typed';
	const nonNull = checker.getNonNullableType(t);
	const symName = nonNull.getSymbol()?.name ?? '';
	if (symName === 'Map' || symName === 'ReadonlyMap') return 'typed';
	if (!isMap && (symName === 'Set' || symName === 'ReadonlySet' || checker.isArrayType(nonNull) || checker.isTupleType(nonNull) || (nonNull.flags & ts.TypeFlags.StringLike) !== 0)) return 'typed';
	if (nonNull.flags & (ts.TypeFlags.NumberLike | ts.TypeFlags.BooleanLike | ts.TypeFlags.BigIntLike | ts.TypeFlags.ESSymbolLike | ts.TypeFlags.StringLike)) return 'dynamic';
	const iterSym = nonNull.getProperties().find((p) => p.escapedName === '__@iterator' || p.name === '[Symbol.iterator]');
	if (!iterSym && !checker.isArrayType(nonNull) && !checker.isTupleType(nonNull)) return 'dynamic';
	if (isMap) {
		const el = checker.getTypeArguments(nonNull as ts.TypeReference)[0];
		if (!el || (!checker.isTupleType(el) && !el.isUnion())) return 'dynamic';
		if (el.isUnion() && !el.types.every((u) => checker.isTupleType(u))) return 'dynamic';
	}
	return 'typed';
}

/** Lower `new Map(args)` / `new Set(args)` when empty (`()` / `null` / `undefined`) or dynamically iterated; returns null for the typed iterable path. */
export function collectionInitPlan(args: readonly ts.Expression[], checker: ts.TypeChecker, isAny: (e: ts.Expression) => boolean, isMap: boolean, allowDynamic: boolean): { kind: 'empty' } | { kind: 'dynamic'; src: ts.Expression } | null {
	if (!args.length) return { kind: 'empty' };
	const src = args[0];
	const kind = collectionArgKind(src, checker, isMap);
	if (kind === 'empty') return { kind: 'empty' };
	if (allowDynamic && (isAny(src) || kind === 'dynamic')) return { kind: 'dynamic', src };
	return null;
}
