// DataView.prototype.get*/set* and TypedArray.prototype.set argument coercions shared by Swift and Kotlin.
import ts from 'typescript';
import { undefinedLiteral } from '../lang.ts';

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
	const val = !valArg || undefinedLiteral(valArg) ? (isBig ? ops.nullLit : ops.zero) : isBig ? (ops.typeOf(valArg).replace(/[?!]$/, '') === 'JSBigInt' ? ops.expr(valArg) : ops.coerceAny(valArg)) : num(valArg);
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
