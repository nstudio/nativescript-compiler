// Calls of statics as Swift: staticCall, Object.defineProperties and the promise combinators.
import ts from 'typescript';
import { TYPED_ARRAYS } from '../semantics/globals.ts';
import { functionParts, heldType, ident, isFunctionType, isNullish, isOptional, optionalType, splitTopLevel, swiftString, RT } from './syntax.ts';
import type { Translator } from './translator.ts';
import { convertCombinatorPromise, literalKey, statementLevel, undefinedLiteral } from '../semantics/lang.ts';
import { arrayFromLengthInit, objectCoercibleArgMayBeNullish } from '../semantics/ast.ts';
import { assignsArrayIntoObject, definesDuringConstruction, restrictsField, definedField, shapeArrayGuardAccess } from '../semantics/shapes.ts';
import { CONSOLE } from '../semantics/apis/console.ts';
import { arrayFromArgumentsCall, arrayOfCall, isZeroArgCallback } from '../semantics/apis/array.ts';
import { checkedObjectHasOwn, checkDefinePropertiesDescriptors, nulledFromEntriesCall } from '../semantics/apis/object.ts';
import { staticFunction } from '../semantics/apis/statics.ts';
import { stringCodeArgs } from '../semantics/apis/string.ts';
import { runtimeCall } from '../semantics/apis/api.ts';
import { typedArrayOfArg } from '../semantics/apis/dataview.ts';
import { isKit, isUntyped, spelledType } from '../semantics/types.ts';

export const staticCallsMethods = {
	/** `Math.max`, `JSON.parse`, `Object.keys`, `Promise.all`, `console.log`… */
	staticCall(this: Translator, owner: string, member: string, e: ts.CallExpression): string {
		const s = staticFunction(owner, member);
		if (!s) throw this.error(e, `${owner}.${member}`, 'library-member');
		const method = s.name;
		const arg = (k: number) => e.arguments[k];
		const T = () => this.typeOf(e);
		if (TYPED_ARRAYS.includes(owner) && (method === 'of' || method === 'from')) {
			const t = `JS${owner}`;
			const value = owner.startsWith('Big') ? 'JSBigInt' : 'Double';
			if (method === 'of') {
				if (e.arguments.some(ts.isSpreadElement)) return `${t}(${this.packed(e.arguments, `JSArray<${value}>`, this.restSlot(e, value))}.storage)`;
				return `${t}.of(${e.arguments.map((x) => typedArrayOfArg(this, owner, x, (n) => this.restArgument(e, n, value), (c) => this.marks.tryCode(`${RT.jsToBigIntElement}(${c})`), (c) => this.marks.tryCode(`${RT.jsToNumberThrowing}(${c})`))).join(', ')})`;
			}
			if (e.arguments.length === 1) return this.typedArrayOf(t, arg(0));
			return `${t}.from(try ${RT.jsArrayFromMapped}(${this.coerce(arg(0), 'Any?')}, ${this.coerce(arg(1), 'Any?')}${arg(2) ? `, ${this.coerce(arg(2), 'Any?')}` : ''}))`;
		}
		switch (owner) {
			case 'Math':
				return this.math(method, e);
			case 'ArrayBuffer':
				if (method === 'isView') return `JSArrayBuffer.isView(${arg(0) ? this.restArgument(e, arg(0), 'Any?') : 'nil'})`;
				break;
			case 'console': {
				const fn = RT[CONSOLE[method].op];
				if (e.arguments.some(ts.isSpreadElement)) return `${fn}(spread: ${this.packed(e.arguments, 'JSArray<Any?>', this.restSlot(e, 'Any?'))}.storage)`;
				return `${fn}(${e.arguments.map((x) => this.restArgument(e, x, 'Any?')).join(', ')})`;
			}
			case 'JSON':
				if (method === 'parse') {
					const a = arg(0);
					const nullDefault = a && ts.isCallExpression(a) && this.core.optionalKitValue(a) && a.arguments.some((x) => ts.skipOuterExpressions(x).kind === ts.SyntaxKind.NullKeyword);
					const text = nullDefault ? `(${this.rawRead(a)} ?? "null")` : this.str(a);
					return `${RT.jsJSONParse}(${text}${arg(1) ? `, reviver: ${this.restArgument(e, arg(1), 'Any?')}` : ''})`;
				}
				// Undefined, a function or a symbol stringifies to undefined.
				if (method === 'stringify') {
					const replacer = arg(1) && arg(1).kind !== ts.SyntaxKind.NullKeyword && !(ts.isIdentifier(arg(1)) && arg(1).getText() === 'undefined') ? `, replacer: ${this.restArgument(e, arg(1), 'Any?')}` : '';
					return this.undefinedAs(`${RT.jsJSONStringifyChecked}(${this.restArgument(e, arg(0), 'Any?')}${arg(2) ? `, ${this.restArgument(e, arg(2), 'Any?')}` : replacer ? ', nil' : ''}${replacer})`, T());
				}
				break;
			case 'Object': {
				const checkedHasOwn = method === 'hasOwn' ? checkedObjectHasOwn(e, this.checker, !!this.library, (x) => (x ? this.restArgument(e, x, 'Any?') : 'nil'), (x) => (x ? this.propertyKey(x) : '"undefined"'), (recv, key) => this.marks.ownTried(`{ () throws -> Bool in let __o: Any? = ${recv}; _ = try ${RT.jsRequireObjectCoercible}(__o); return ${RT.jsHasOwn}(__o, ${key}) }()`)) : null;
				if (checkedHasOwn) return checkedHasOwn;
				const requireObj = !this.library && objectCoercibleArgMayBeNullish(e, this.checker);
				// A literal (with spreads) is built as an untyped object whatever record type it has.
				const record = ['keys', 'values', 'entries'].includes(method) && isKit(spelledType(this.typeOf(arg(0))), 'JSRecord') && !ts.isObjectLiteralExpression(arg(0));
				if (record) return `${this.expr(arg(0))}.${method}`;
				// A function's keys are its function object's.
				const keyed = (x: ts.Expression | undefined) => (!x ? 'nil' : isFunctionType(this.typeOf(x)) ? this.coerce(x, 'Any?') : this.expr(x));
				if (method === 'keys') {
					return requireObj
						? this.marks.ownTried(`{ (__o: Any?) throws -> JSArray<String> in _ = try ${RT.jsRequireObjectCoercible}(__o); return JSArray(${RT.jsKeysOf}(__o)) }(${keyed(arg(0))})`)
						: `JSArray(${RT.jsKeysOf}(${keyed(arg(0))}))`;
				}
				if (method === 'values' || method === 'entries') {
					const el = T().replace(/^JSArray<(.*)>$/, '$1');
					const declared = method === 'values' ? el : el.replace(/^\(String, (.*)\)$/, '$1');
					const value = arg(0) && this.states.optionalElementsOf(arg(0)) ? optionalType(declared) : declared;
					const read = this.fromAnyCode(`try ${RT.jsGet}(__o, $0)`, value);
					const check = requireObj ? `_ = try ${RT.jsRequireObjectCoercible}(__o); ` : '';
					const made = `{ (__o: Any?) throws -> JSArray<${method === 'values' ? value : `(String, ${value})`}> in ${check}return JSArray(try ${RT.jsKeysOf}(__o).compactMap { guard ${RT.jsPropertyIsEnumerable}(__o, $0) else { return nil }; return ${method === 'values' ? read : `($0, ${read})`} }) }(${keyed(arg(0))})`;
					return this.marks.ownTried(made);
				}
				const nulledFromEntries = method === 'fromEntries' ? nulledFromEntriesCall(e, this.checker, RT.jsObjectFromEntries, (a) => this.iterable(a), 'nilIsNull: true') : null;
				if (nulledFromEntries) return nulledFromEntries;
				if (method === 'seal' || method === 'preventExtensions') return `${RT.jsRestrict}(${this.expr(arg(0))}, sealed: ${method === 'seal'})`;
				if (method === 'getOwnPropertyDescriptor') return `${RT.jsOwnPropertyDescriptor}(${this.restArgument(e, arg(0), 'Any?')}, ${this.propertyKey(arg(1))})`;
				if (method === 'defineProperty' || method === 'defineProperties') this.refuseRunTimeDefine(e);
				if (method === 'defineProperties') checkDefinePropertiesDescriptors(arg(0), arg(1), (t, k, d) => this.checkFieldDefinition(t, k, d));
				if (method === 'defineProperties') {
					if (ts.isObjectLiteralExpression(arg(1))) return this.defineProperties(arg(0), arg(1) as ts.ObjectLiteralExpression);
					const code = `${RT.jsDefineProperties}(${this.restArgument(e, arg(0), 'Any?')}, ${this.coerce(arg(1), 'Any?')})`;
					return isUntyped(spelledType(T())) || statementLevel(e) ? code : this.fromAnyCode(code, T(), true);
				}
				// The overload by result: `Partial<Record<K, T[]>>` holds optional groups.
				if (method === 'groupBy') return /^JSRecord<.*>$/.test(T()) ? this.marks.ownTried(`(${RT.jsObjectGroupBy}(${this.iterable(arg(0))}, ${this.fn(arg(1))}) as ${T()})`) : this.fromAnyCode(this.marks.ownTried(`${RT.jsObjectGroupBy}(${this.iterable(arg(0))}, ${this.fn(arg(1))}) as JSRecord<Any?>`), T(), true);
				if (method === 'create' && (e.arguments.length === 1 || e.arguments.length === 2)) {
					return e.arguments.length === 1
						? `${RT.jsObjectCreate}(${this.restArgument(e, e.arguments[0], 'Any?')})`
						: `${RT.jsObjectCreate}(${this.restArgument(e, e.arguments[0], 'Any?')}, ${this.restArgument(e, e.arguments[1], 'Any?')})`;
				}
				if (method === 'defineProperty') {
					const d = arg(2);
					this.checkFieldDefinition(arg(0), arg(1), d);
					const code = `${RT.jsDefineProperty}(${this.restArgument(e, arg(0), 'Any?')}, ${this.propertyKey(arg(1))}, ${ts.isObjectLiteralExpression(d) ? this.dynamicObject(d) : this.coerce(d, 'Any?')})`;
					return isUntyped(spelledType(T())) || statementLevel(e) ? code : this.fromAnyCode(code, T(), true);
				}
				if (method === 'assign') {
					// The target is an open JavaScript object: a literal there is untyped, so the sources' keys all land.
					const target = ts.isObjectLiteralExpression(arg(0)) ? this.dynamicObject(arg(0) as ts.ObjectLiteralExpression) : this.restArgument(e, arg(0), 'Any?');
					// Sources spread from an array (`Object.assign({}, ...parts)`): each of its elements, in order.
					const code = e.arguments.slice(1).some(ts.isSpreadElement) ? `${RT.jsObjectAssign}(${target}, spread: ${this.packed(e.arguments.slice(1), 'JSArray<Any?>')}.storage)` : `${RT.jsObjectAssign}(${[target, ...e.arguments.slice(1).map((x) => this.restArgument(e, x, 'Any?'))].join(', ')})`;
					const t = T();
					if (assignsArrayIntoObject(e, this.checker) && !statementLevel(e)) {
						if (isUntyped(spelledType(t)) || (this.checker.getContextualType(e)?.flags ?? 0) & ts.TypeFlags.Any) return code;
						throw this.error(e, 'Object.assign of an array into an object, typed as the array, read as anything but an untyped value');
					}
					// Properties assigned onto a function (`Object.assign(memoized, { release })`) leave a function, which no class holds.
					const callable = this.checker.getTypeAtLocation(arg(0)).getCallSignatures().length > 0;
					// `Object.assign(target, ..., undefined)` narrows to `never` in TypeScript's intersection overload, though JS ignores null/undefined sources.
					const effT = t === 'Never' ? ((ctx) => (ctx ? this.type(ctx, e) : 'Any?'))(this.checker.getContextualType(e)) : t;
					return isUntyped(spelledType(effT)) || effT === 'Never' || callable || statementLevel(e) ? code : this.fromAnyCode(code, effT, true);
				}
				break;
			}
			case 'Array':
				if (method === 'isArray') {
					const g = !this.library ? shapeArrayGuardAccess(arg(0), (t) => this.isObjectShape(t), (x) => this.typeOf(x)) : null;
					if (g) this.shapeDynamicTypes.add(this.typeOf(g.prop.expression));
					return `JSArray<Any?>.isArray(${g ? `${this.expr(g.prop.expression)}${g.optional && this.typeOf(g.prop.expression).endsWith('?') ? '?' : ''}[jsKey: ${swiftString(g.prop.name.text)}]` : this.restArgument(e, arg(0), 'Any?')})`;
				}
				if (method === 'from' && e.arguments.length === 1 && ts.isObjectLiteralExpression(arg(0))) {
					const lenInit = arrayFromLengthInit(arg(0) as ts.ObjectLiteralExpression);
					if (lenInit) {
						const el = T().replace(/^JSArray<(.*)>$/, '$1');
						const val = this.zero(el) ?? (isOptional(el) || isUntyped(spelledType(el)) ? 'nil' : `unsafeBitCast(nil as AnyObject?, to: ${el}.self)`);
						return `${T()}.from(length: ${this.expr(lenInit)}) { (_: Double) -> ${el} in ${val} }`;
					}
				}
				if (method === 'from' && e.arguments.length === 1) {
					const el = T().replace(/^JSArray<(.*)>$/, '$1');
					const a0 = arg(0);
					let srcEl = /^JS(?:Iterator|Iterable|Generator|Array|Set)<(.+)>[?!]?$/.exec(this.typeOf(a0))?.[1];
					const iterated = ts.isCallExpression(a0) && ts.isPropertyAccessExpression(a0.expression) && ['entries', 'keys', 'values'].includes(a0.expression.name.text) ? a0.expression.name.text : null;
					const mapOwner = iterated ? ((a0 as ts.CallExpression).expression as ts.PropertyAccessExpression).expression : a0;
					const mapDecl = this.declaredTypeOf(mapOwner) ?? this.typeOf(mapOwner);
					const mapMatch = /^JSMap<(.+)>[?!]?$/.exec(mapDecl);
					if (mapMatch) {
						const [mk, mv] = splitTopLevel(mapMatch[1]);
						const heldK = heldType(this.heldElements(mapOwner, mk));
						const heldV = heldType(this.heldElements(mapOwner, mv));
						srcEl = iterated === 'keys' ? heldK : iterated === 'values' ? heldV : `(${heldK}, ${heldV})`;
					}
					if (srcEl && srcEl !== el) {
						const { result: mapped, throws: convThrows } = this.marks.trackThrows(() => this.convert('__e', srcEl, el));
						const cellKind = this.marks.cellOf(mapped)?.kind;
						const throws = convThrows || cellKind === 'fromScript' || cellKind === 'fromScriptOrNil';
						return `${T()}(${this.marks.tryIf(throws, `Array(${this.iterable(a0)}).map { (__e: ${srcEl}) ${throws ? 'throws ' : ''}-> ${el} in ${mapped} }`)})`;
					}
					return `${T()}.from(${this.iterable(a0)})`;
				}
				if (method === 'from' && (e.arguments.length === 2 || e.arguments.length === 3) && ts.isObjectLiteralExpression(arg(0))) {
					const lenInit = arrayFromLengthInit(arg(0) as ts.ObjectLiteralExpression);
					const fn = arg(1);
					if (!lenInit || !(ts.isArrowFunction(fn) || ts.isFunctionExpression(fn))) throw this.error(e, 'Array.from of this object');
					const el = T().replace(/^JSArray<(.*)>$/, '$1');
					const params = fn.parameters.filter((p) => !(ts.isIdentifier(p.name) && p.name.text === 'this'));
					const index = params[1] ? ident((params[1].name as ts.Identifier).text) : '_';
					const value = params[0] && ts.isIdentifier(params[0].name) && params[0].name.text !== '_' ? `let ${ident(params[0].name.text)}: Any? = nil; ` : '';
					return this.ignoringThisArg(e, arg(0), () => {
						const body = ts.isBlock(fn.body) ? this.functionBody(fn, el, this.indent).slice(1, -1) : ` return ${this.marks.tryBefore(this.tryPrefix(fn.body), this.coerce(fn.body, el))} `;
						return `${T()}.from(length: ${this.expr(lenInit)}) { (${index}: Double) ${this.throwsInfo.fn(fn) ? 'throws ' : ''}-> ${el} in ${value}${body}}`;
					});
				}
				if (method === 'from' && (e.arguments.length === 2 || e.arguments.length === 3))
					return this.ignoringThisArg(e, arg(0), () => {
						const srcEl = this.elementTypeOf(arg(0));
						const mapFn = arg(1);
						const outEl = T().replace(/^JSArray<(.*)>[?!]?$/, '$1');
						const fromArgs = arrayFromArgumentsCall(mapFn, this.checker, this.isAny(mapFn), (d) => this.readsArguments(d), () => {
							const raw = this.marks.tryCode(`${RT.jsCall}(${this.coerce(mapFn, 'Any?')}, __e, __i)`);
							return `JSArray<${srcEl}>.from(${this.iterable(arg(0))}).map({ (__e: ${srcEl}, __i: Double) throws -> ${outEl} in ${isUntyped(spelledType(outEl)) ? raw : this.fromAnyCode(raw, outEl, true)} })`;
						});
						if (fromArgs) return fromArgs;
						if (isZeroArgCallback(mapFn, this.checker)) {
							const isLit = ts.isArrowFunction(mapFn) || ts.isFunctionExpression(mapFn);
							const throwing = isLit ? this.throwsInfo.fn(mapFn) : this.valueThrows(mapFn);
							const retT = isLit ? this.returnTypeOf(mapFn) : (functionParts(this.typeOf(mapFn).replace(/^\((.*)\)[?!]$/, '$1'))?.result ?? 'Any?');
							const call = this.marks.tryIf(throwing, `(${this.fn(mapFn)})()`);
							const body = retT === 'Void' ? `${call}; return ${isOptional(outEl) || isUntyped(spelledType(outEl)) ? 'nil' : (this.zero(outEl) ?? 'nil')}` : `return ${this.convert(call, retT, outEl)}`;
							return `JSArray<${srcEl}>.from(${this.iterable(arg(0))}).map({ (_: ${srcEl}) ${throwing ? 'throws ' : ''}-> ${outEl} in ${body} })`;
						}
						return `JSArray<${srcEl}>.from(${this.iterable(arg(0))}).map(${this.expr(mapFn)})`;
					});
				if (method === 'of') return arrayOfCall(e, T(), () => this.packed(e.arguments, T()), (_el, items) => `${T()}([${items.join(', ')}])`, (x, el) => this.restArgument(e, x, el));
				// `Array.apply(thisArg, list)`: `Array(...list)`, a length when the list is one number.
				if (method === 'apply' && e.arguments.length === 2) {
					const made = `${RT.jsArrayConstruct}(${this.restArgument(e, arg(1), 'JSArray<Any?>')}.storage)`;
					return T() === 'JSArray<Any?>' ? made : this.fromAny(this.marks.castCode(made, 'Any', 'as'), T());
				}
				// Android's `Array.create(javaType, length)` in cross-platform files (dead on iOS): never runs on Apple.
				if (method === 'create' && e.arguments.length === 2) return `JSArray<Any?>()`;
				break;
			case 'Number':
				// A number that may be undefined (one an untrusted value was placed in) is none of these.
				// Anything but a number is none of these: they do not convert their argument.
				if (['isInteger', 'isSafeInteger', 'isFinite', 'isNaN'].includes(method) && !['Double', 'Double?'].includes(this.typeOf(arg(0)))) {
					const test = method === 'isInteger' ? `${RT.jsIsInteger}($0)` : method === 'isSafeInteger' ? `${RT.jsIsSafeInteger}($0)` : `$0.${method}`;
					return `((${this.coerce(arg(0), 'Any?')} as? Double).map { ${test} } ?? false)`;
				}
				if (['isInteger', 'isSafeInteger', 'isFinite', 'isNaN'].includes(method) && this.typeOf(arg(0)) === 'Double?') {
					const test = method === 'isInteger' ? `${RT.jsIsInteger}($0)` : method === 'isSafeInteger' ? `${RT.jsIsSafeInteger}($0)` : `$0.${method}`;
					return `(${this.expr(arg(0))}.map { ${test} } ?? false)`;
				}
				if (method === 'isInteger') return `${RT.jsIsInteger}(${this.expr(arg(0))})`;
				if (method === 'isSafeInteger') return `${RT.jsIsSafeInteger}(${this.expr(arg(0))})`;
				if (method === 'isFinite') return `(${this.expr(arg(0))}).isFinite`;
				if (method === 'isNaN') return `(${this.expr(arg(0))}).isNaN`;
				if (method === 'parseInt') return `${RT.jsParseInt}(${this.str(arg(0))}${arg(1) ? `, ${this.expr(arg(1))}` : ', nil'})`;
				break;
			case 'String':
				if (method === 'fromCharCode' && e.arguments.some(ts.isSpreadElement)) return `${RT.jsFromCharCode}(codes: ${this.packed(e.arguments, 'JSArray<Double>')}.storage)`;
				if (method === 'fromCodePoint' && e.arguments.some(ts.isSpreadElement)) return `${RT.jsFromCodePoint}(codes: ${this.packed(e.arguments, 'JSArray<Double>')}.storage)`;
				if (method === 'fromCharCode' || method === 'fromCodePoint') return `${method === 'fromCharCode' ? RT.jsFromCharCode : RT.jsFromCodePoint}(${stringCodeArgs(method, e.arguments, (x) => (this.typeOf(x) === 'Double' ? this.expr(x) : this.marks.tryCode(`${RT.jsToNumberThrowing}(${this.coerce(x, 'Any?')})`)), 'Double.nan')})`;
				break;
			case 'BigInt':
				if (method === 'asIntN' || method === 'asUintN') return `JSBigInt.${method}(${this.coerce(arg(0), 'Any?')}, ${this.coerce(arg(1), 'Any?')})`;
				break;
			case 'Symbol':
				if (method === 'for') return `JSSymbol.for(${this.str(arg(0))})`;
				if (method === 'keyFor') return `JSSymbol.keyFor(${this.expr(arg(0))})`;
				break;
			case 'Date':
				if (method === 'now') return 'JSDate.now()';
				if (method === 'parse') return `JSDate.parse(${this.str(arg(0))})`;
				if (method === 'UTC') return `JSDate.UTC(${e.arguments.map((x) => this.toNumber(x)).join(', ')})`;
				break;
			case 'Map':
				if (method === 'groupBy') return `${RT.jsMapGroupBy}(${this.iterable(arg(0))}, ${this.fn(arg(1))})`;
				break;
			case 'Promise': {
				if (method === 'withResolvers') return `${T()}()`;
				// `return Promise.resolve(x)` where the function declares the promise's type: that type, the value converted to it.
				const returnedPromise = method === 'resolve' && ts.isReturnStatement(ts.walkUpParenthesizedExpressions(e.parent)) && /^JSPromise<.*>$/.test(this.returnType) ? this.returnType : null;
				const wanted = returnedPromise ?? (method === 'resolve' && this.checker.getContextualType(e) ? this.type(this.checker.getContextualType(e)!, e) : null);
				const t = wanted && /^JSPromise<.*>$/.test(wanted) ? wanted : T();
				const markPromise = (code: string, m: 'resolve' | 'reject' | 'race' | 'any', inner: string) => this.marks.promiseStaticCode(code, inner, m);
				if (method === 'resolve' && t === 'JSPromise<Void>' && arg(0) && undefinedLiteral(arg(0))) return markPromise(`${t}.resolve(())`, 'resolve', 'Void');
				if (method === 'resolve' && arg(0) && isNullish(arg(0))) {
					const inner = t.replace(/^JSPromise<(.*)>$/, '$1');
					if (inner !== 'Void' && !isOptional(inner) && !isUntyped(spelledType(inner))) return markPromise(`JSPromise<Any?>.resolve(nil)`, 'resolve', 'Any?');
				}
				if (method === 'resolve') {
					const inner = t.replace(/^JSPromise<(.*)>$/, '$1');
					const out = arg(0) ? (isKit(spelledType(this.typeOf(arg(0))), 'JSPromise') ? `${t}.resolve(${this.expr(arg(0))})` : `${t}.resolve(${this.restArgument(e, arg(0), inner)})`) : `${t}.resolve(())`;
					return markPromise(out, 'resolve', inner);
				}
				// `return Promise.reject(err)` from a function giving a promise of a value: rejected, it is that promise as well as any.
				const returned = t === 'JSPromise<Never>' && ts.isReturnStatement(e.parent) && /^JSPromise<.*>$/.test(this.returnType) ? this.returnType : t;
				if (method === 'reject') return markPromise(`${returned}.reject(${arg(0) ? this.restArgument(e, arg(0), 'Any?') : 'nil'})`, 'reject', returned.replace(/^JSPromise<(.*)>$/, '$1'));
				if (['all', 'allSettled', 'race', 'any'].includes(method)) {
					const src = arg(0);
					if (ts.isArrayLiteralExpression(src)) return this.promiseCombinator(method, src, t);
					// A variable as Swift holds it, which may be untyped where TypeScript narrowed what it was filled with.
					const typed = /^JSArray<JSPromise<(.*)>>$/.exec((ts.isIdentifier(src) ? this.declaredTypeOf(src) : null) ?? this.typeOf(src));
					const resultElem = method === 'all' ? /^JSPromise<JSArray<(.*)>>[?!]?$/.exec(t)?.[1] : undefined;
					if (typed && (!resultElem || typed[1] === resultElem)) {
						const out = `JSPromise<${typed[1]}>.${method}(${this.expr(src)})`;
						return method === 'race' || method === 'any' ? markPromise(out, method, typed[1]) : out;
					}
					// An array of untyped values (`const toClose = []`) or any iterable / non-iterable value (null, undefined, poisoned iterator).
					const srcArray = !isNullish(src) && isKit(spelledType(this.typeOf(src).replace(/[?!]$/, '')), 'JSArray') && !this.typeOf(src).endsWith('?');
					const rawCode = srcArray ? `JSPromise<Any?>.${method}(${this.presentCode(this.coerce(src, 'JSArray<Any?>'), 'JSArray<Any?>')})` : `JSPromise<Any?>.${method}Any(${this.coerce(src, 'Any?')})`;
					const code = srcArray && (method === 'race' || method === 'any') ? markPromise(rawCode, method, 'Any?') : rawCode;
					const made = method === 'all' ? 'JSPromise<JSArray<Any?>>' : method === 'allSettled' ? 'JSPromise<JSArray<JSObject>>' : 'JSPromise<Any?>';
					return t === made ? code : method === 'all' ? this.untypedAll(src, t) : this.convert(code, made, t);
				}
				break;
			}
		}
		// After the owner's cases: a type they read first makes the shape it names, which the output keeps.
		if (s.args) return runtimeCall(this, s, e);
		throw this.error(e, `${owner}.${method}`, 'library-member');
	},

	/**
	 * `Object.defineProperty` on an app class's instance that makes one of its declared fields an accessor, read-only,
	 * hidden or fixed: the class's Swift field keeps none of these.
	 */
	checkFieldDefinition(this: Translator, target: ts.Expression, key: ts.Node | undefined, descriptor: ts.Node): void {
		if (this.library) return;
		const cls = this.checker.getNonNullableType(this.checker.getTypeAtLocation(target)).getSymbol()?.valueDeclaration;
		if (!cls || !ts.isClassLike(cls) || cls.getSourceFile().isDeclarationFile || this.pluginFiles.has(cls.getSourceFile().fileName)) return;
		if (!restrictsField(descriptor)) return;
		const keyText = key && (ts.isStringLiteralLike(key) || ts.isIdentifier(key) || ts.isNumericLiteral(key)) ? key.text : undefined;
		const field = keyText !== undefined ? this.checker.getTypeAtLocation(target).getProperty(keyText)?.valueDeclaration : undefined;
		const declared = !!field && (ts.isPropertyDeclaration(field) || ts.isParameter(field)) && !field.getSourceFile().isDeclarationFile;
		if (keyText !== undefined && !declared) return;
		const during = keyText !== undefined && definesDuringConstruction(target);
		if (keyText !== undefined && !during && definedField(this.states, () => this.shapeFacts(), target, keyText)) return;
		throw this.error(
			key ?? target,
			keyText === undefined ? 'Object.defineProperty with a key known only at run time on a class instance, with a descriptor that may restrict a declared field' : during ? `Object.defineProperty on \`this\` while its class constructs it, making a declared field (${keyText}) an accessor, read-only, hidden or fixed: the constructor and field initializers read the Swift field directly; define it after \`new\` returns` : `Object.defineProperty making a declared field (${keyText}) of a class whose objects keep no descriptor for it (an Error subclass's) an accessor, read-only, hidden or fixed`,
		);
	},

	/**
	 * `Object.defineProperties(object, { key: descriptor, … })`, key by key. A field the object's
	 * class declares takes the descriptor's value; its attributes (writable, enumerable) are not kept.
	 */
	defineProperties(this: Translator, target: ts.Expression, map: ts.ObjectLiteralExpression): string {
		// An object with effects (`this.parent`) is evaluated once.
		if (!this.pure(target) && target.kind !== ts.SyntaxKind.ThisKeyword && !this.subst.has(target)) {
			const tmp = this.fresh('__target');
			const value = `${this.marks.tryBefore(this.tryPrefix(target), this.expr(target))}`;
			this.subst.set(target, tmp);
			// Checked once where it is read into the temporary.
			this.checkedNodes.add(target);
			try {
				return `({ () throws -> Any? in let ${tmp} = ${value}; return try ${this.defineProperties(target, map)} }())`;
			} finally {
				this.subst.delete(target);
				this.checkedNodes.delete(target);
			}
		}
		const type = this.checker.getNonNullableType(this.checker.getTypeAtLocation(target));
		const steps = map.properties
			.map((p) => {
				if (!ts.isPropertyAssignment(p) || !ts.isObjectLiteralExpression(p.initializer) || ts.isComputedPropertyName(p.name)) throw this.error(p, 'a property of Object.defineProperties other than a literal descriptor');
				const key = literalKey(p.name, this.checker) ?? p.name.getText();
				const field = type.getProperty(key)?.valueDeclaration;
				if (field && ts.isPropertyDeclaration(field) && !field.getSourceFile().isDeclarationFile && !this.isAny(target) && !definedField(this.states, () => this.shapeFacts(), target, key)) {
					const value = p.initializer.properties.find((q): q is ts.PropertyAssignment => ts.isPropertyAssignment(q) && q.name.getText() === 'value');
					return value ? `${this.marks.tryBefore(this.tryPrefix(value.initializer), this.expr(target))}.${ident(key)} = ${this.coerce(value.initializer, this.typeOf(field.name))}` : '';
				}
				return this.marks.tryCode(`${RT.jsDefineProperty}(${this.coerce(target, 'Any?')}, ${swiftString(key)}, ${this.dynamicObject(p.initializer)})`);
			})
			.filter(Boolean);
		return `({ () throws -> Any? in ${steps.join('; ')}; return ${this.coerce(target, 'Any?')} }())`;
	},

	/** `Promise.all(values)` of untyped values whose result is typed (`Promise<void[]>`): read as that type when it settles, with no further step. */
	untypedAll(this: Translator, src: ts.Expression, result: string): string {
		const to = result.replace(/[?!]$/, '').slice(10, -1);
		const value = to === 'JSArray<Any?>' ? 'JSArray<Any?>(__v)' : this.fromAny('(JSArray<Any?>(__v) as Any?)', to);
		const srcArray = !isNullish(src) && isKit(spelledType(this.typeOf(src).replace(/[?!]$/, '')), 'JSArray') && !this.typeOf(src).endsWith('?');
		return srcArray
			? `JSPromise<Any?>.all(${this.presentCode(this.coerce(src, 'JSArray<Any?>'), 'JSArray<Any?>')}, as: { (__v: [Any?]) -> ${to} in ${value} })`
			: `JSPromise<Any?>.allAny(${this.coerce(src, 'Any?')}, as: { (__v: [Any?]) -> ${to} in ${value} })`;
	},

	/** `Promise.all([a, b])` and friends over a literal list, which TypeScript types as a tuple. */
	promiseCombinator(this: Translator, method: string, list: ts.ArrayLiteralExpression, result: string): string {
		if (list.elements.some(ts.isSpreadElement)) throw this.error(list, `Promise.${method} over a spread`);
		const values = list.elements.map((x) => this.typeOf(x).replace(/^JSPromise<(.*)>\??$/, '$1'));
		const promise = (x: ts.Expression, k: number) => {
			const xt = this.typeOf(x);
			if (isKit(spelledType(xt.replace(/\?$/, '')), 'JSPromise')) {
				const code = this.expr(x);
				if (xt.endsWith('?') || ts.isOptionalChain(x)) {
					const v = values[k];
					if (v === 'Void' || isOptional(v) || isUntyped(spelledType(v))) return `(${code} ?? JSPromise<${v}>.resolve(${v === 'Void' ? '()' : 'nil'}))`;
					const ov = optionalType(v);
					return `((${code}).map { $0.then { $0 as ${ov} } } ?? JSPromise<${ov}>.resolve(nil))`;
				}
				return code;
			}
			return `JSPromise<${values[k]}>.resolve(${this.expr(x)})`;
		};
		const same = values.every((v) => v === values[0]);
		const tuple = result.replace(/^JSPromise<(.*)>$/, '$1');
		const toTuple = (element: string) => `.then { (__a: JSArray<${element}>) -> ${tuple} in (${values.map((_, k) => `__a[${k}]`).join(', ')}) }`;
		if (values.length === 0) return method === 'allSettled' && result === 'JSPromise<JSArray<Any?>>' ? 'JSPromise<JSArray<Any?>>.resolve(JSArray<Any?>())' : (method === 'race' || method === 'any') && tuple === 'Never' ? `JSPromise<Never>.${method}(JSArray<JSPromise<Never>>([]))` : `JSPromise<Any?>.${method}(JSArray<Any?>([]))`;
		if (method === 'all') {
			if (values.length >= 2 && values.length <= 4 && tuple.startsWith('(')) return `${RT.jsPromiseAll}(${list.elements.map(promise).join(', ')})`;
			if (values.length >= 2 && values.length <= 4 && /^JSArray<Any\?>$/.test(tuple)) return `JSPromise<Any?>.all(JSArray<Any?>([${list.elements.map((x) => this.expr(x)).join(', ')}]))`;
			if (values.length === 1) {
				const el = /^JSArray<(.*)>$/.exec(tuple)?.[1];
				if (!el) return `${promise(list.elements[0], 0)}`;
				if (values[0] === el && !isUntyped(spelledType(el))) return `JSPromise<${el}>.all(JSArray<JSPromise<${el}>>([${promise(list.elements[0], 0)}]))`;
				return result === 'JSPromise<JSArray<Any?>>' ? `JSPromise<Any?>.all(JSArray<Any?>([${this.expr(list.elements[0])}]))` : this.untypedAll(list, result);
			}
			if (same) return `JSPromise<${values[0]}>.all(JSArray<JSPromise<${values[0]}>>([${list.elements.map(promise).join(', ')}]))${toTuple(values[0])}`;
			throw this.error(list, 'Promise.all over more than four values of different types');
		}
		if (method === 'allSettled') return `JSPromise<Any?>.allSettled(JSArray<Any?>([${list.elements.map((x) => this.expr(x)).join(', ')}]))${tuple.startsWith('(') ? toTuple('JSObject') : ''}`;
		if (!same) return convertCombinatorPromise(`JSPromise<Any?>.${method}(JSArray<Any?>([${list.elements.map((x) => this.expr(x)).join(', ')}]))`, result, (c, f, to) => this.convert(c, f, to));
		return `JSPromise<${values[0]}>.${method}(JSArray<JSPromise<${values[0]}>>([${list.elements.map(promise).join(', ')}]))`;
	},
};
