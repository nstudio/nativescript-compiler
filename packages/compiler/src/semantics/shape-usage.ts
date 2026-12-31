// Whole-program shape usage & escape analysis (shared across Swift & Kotlin backends).
// Computes which object shapes / interfaces require full `JSDynamic` reflection, which require
// `fromJS` / `init(jsObject:)` deserialization, and which can lower to lean `JSDynamic` (Tier A)
// or plain native DTO classes (Tier B).
import ts from 'typescript';

export interface ShapeFieldLike {
	readonly name: string;
	readonly type: string;
	readonly symbol?: boolean;
	readonly key?: string;
	readonly accessor?: unknown;
}

export interface ShapeUsage {
	/** Shapes that may be deserialized from `Any?` (`S(jsObject:)`, `S.fromJS`, `S.jsView`, generic `jsConverted`/`jsCastTo`, `viewed`, protocols, kit, or field of a `JSDynamic` shape). */
	readonly deserialized: Set<string>;
	/** Shapes that receive `jsOrder` from an object literal or `fromJS`. */
	readonly ordered: Set<string>;
	/** Shapes that receive `jsNulls` / `jsUnset` from an object literal or `fromJS`. */
	readonly noted: Set<string>;
	/** Shapes whose instances may escape into `JSDynamic` / `Any?` / dynamic runtime operations (cannot be Plain DTOs). */
	readonly dynamic: Set<string>;
	/** Shapes that require reference semantics (mutated fields, identity comparisons, signal storage, array identity lookups, or recursive direct fields) and cannot lower to value-type `struct` DTOs. */
	readonly referenceRequired: Set<string>;
}

export interface ShapeUsageSeed {
	readonly viewed: ReadonlySet<string>;
	readonly protocols: ReadonlySet<string>;
	readonly ordered: ReadonlySet<string>;
	readonly noted: ReadonlySet<string>;
	readonly dynamicTypes: ReadonlySet<string>;
	readonly deserializedTypes: ReadonlySet<string>;
	readonly flowTypes: ReadonlySet<string>;
	readonly forceDynamic?: ReadonlySet<string>;
}

export interface ShapeCodeScanCallbacks {
	readonly addDeser: (name: string) => void;
	readonly addOrdered: (name: string) => void;
	readonly addNoted: (name: string) => void;
	readonly addArrayElementDeserIfDynamic: (name: string) => void;
	readonly referencedShapes: (typeStr: string) => string[];
}

export interface ShapeUsageInput {
	readonly sourceFiles: readonly ts.SourceFile[];
	readonly checker: ts.TypeChecker;
	readonly candidates: ReadonlySet<string>;
	readonly fieldsByShape: ReadonlyMap<string, readonly ShapeFieldLike[]>;
	readonly emittedCode: readonly string[];
	readonly scanEmittedCode: (code: string, cb: ShapeCodeScanCallbacks) => void;
	readonly resolveType: (t: ts.Type) => string | null;
	readonly isForcedDynamic?: (name: string, fields: readonly ShapeFieldLike[]) => boolean;
	readonly seed: ShapeUsageSeed;
}

/** Extracts candidate shape/interface names referenced anywhere in a Swift or Kotlin type spelling. */
export function referencedShapes(typeStr: string, candidates: ReadonlySet<string>): string[] {
	if (!candidates.size || !typeStr) return [];
	const out: string[] = [];
	const seen = new Set<string>();
	for (const m of typeStr.matchAll(/\b[A-Za-z_]\w*\b/g)) {
		const id = m[0];
		if (candidates.has(id) && !seen.has(id)) {
			seen.add(id);
			out.push(id);
		}
	}
	return out;
}

/** Whether converting from `from` to `to` changes more than optionality/nullability (potential dynamic or cross-shape escape). */
export function isTypeConversionEscape(from: string, to: string): boolean {
	if (from === to) return false;
	const bare = (t: string) => t.replace(/[?!]+$/, '');
	const bf = bare(from);
	const bt = bare(to);
	if (bf === bt) return false;
	const af = /^JSArray<(.+)>$/.exec(bf);
	const at = /^JSArray<(.+)>$/.exec(bt);
	if (af && at && bare(af[1]) === bare(at[1])) return false;
	return true;
}

/** Records types exposed by a `JSDynamic` class's `jsGet`/`jsSet` into the translator's shape escape sets. */
export function recordDynamicClassTypes(
	dynamicTypes: Set<string>,
	deserializedTypes: Set<string>,
	fields: readonly { type: string }[],
	accessors: readonly { type?: string; get?: string | null; set?: string | null; settable?: boolean }[],
	methods: readonly { type?: string; params?: readonly string[]; ret?: string }[],
	symbols: readonly { type: string }[],
): void {
	for (const f of fields) {
		dynamicTypes.add(f.type);
		deserializedTypes.add(f.type);
	}
	for (const a of accessors) {
		if (a.type) {
			dynamicTypes.add(a.type);
			if (a.settable || a.set) deserializedTypes.add(a.type);
		} else {
			if (a.get) dynamicTypes.add(a.get);
			if (a.set) deserializedTypes.add(a.set);
		}
	}
	for (const m of methods) {
		if (m.type) {
			dynamicTypes.add(m.type);
			deserializedTypes.add(m.type);
		}
		if (m.ret) dynamicTypes.add(m.ret);
		for (const p of m.params ?? []) deserializedTypes.add(p);
	}
	for (const s of symbols) {
		dynamicTypes.add(s.type);
		deserializedTypes.add(s.type);
	}
}

const OBJECT_PROTO_PROPS = new Set(['toString', 'valueOf', 'hasOwnProperty', 'isPrototypeOf', 'propertyIsEnumerable', 'toLocaleString', 'constructor', '__proto__']);

const SAFE_ARRAY_MEMBERS = new Set([
	'length',
	'push',
	'unshift',
	'pop',
	'shift',
	'slice',
	'splice',
	'concat',
	'map',
	'filter',
	'forEach',
	'find',
	'findIndex',
	'findLast',
	'findLastIndex',
	'some',
	'every',
	'includes',
	'indexOf',
	'lastIndexOf',
	'at',
	'flatMap',
	'reduce',
	'reduceRight',
	'sort',
	'reverse',
	'toReversed',
	'toSorted',
	'toSpliced',
	'with',
]);

const SAFE_SIGNAL_CALLEES = new Set(['signal', 'computed', 'set', 'update', 'asReadonly']);

function isWideOrUntypedTs(t: ts.Type, checker: ts.TypeChecker, resolveType?: (t: ts.Type) => string | null): boolean {
	if (t.flags & (ts.TypeFlags.Any | ts.TypeFlags.Unknown | ts.TypeFlags.NonPrimitive | ts.TypeFlags.TypeParameter)) return true;
	if (t.isUnion()) {
		const nonNull = t.types.filter((x) => !(x.flags & (ts.TypeFlags.Undefined | ts.TypeFlags.Null | ts.TypeFlags.Void)));
		if (nonNull.some((x) => isWideOrUntypedTs(x, checker, resolveType))) return true;
		// Unions of distinct shapes / heterogeneous primitives lower to `Any?` in Swift and Kotlin.
		if (nonNull.length >= 2 && resolveType) {
			const spelled = resolveType(t);
			if (spelled === 'Any?' || (spelled && /^JS(?:Array|Record)<Any\?>\??$/.test(spelled))) return true;
		}
		return false;
	}
	if (t.isIntersection()) return t.types.some((x) => isWideOrUntypedTs(x, checker, resolveType));
	if (t.flags & ts.TypeFlags.Object) {
		const sym = t.getSymbol();
		if (sym?.name === 'Object' || sym?.name === 'Record') return true;
		if (checker.isArrayType(t) && resolveType) {
			const spelled = resolveType(t);
			if (spelled && /^JSArray<Any\?>\??$/.test(spelled)) return true;
		}
		if (checker.getIndexInfoOfType(t, ts.IndexKind.String) || checker.getIndexInfoOfType(t, ts.IndexKind.Number)) {
			if (!checker.isArrayType(t) && !checker.isTupleType(t)) return true;
		}
		// Empty object type `{}`: accepts any non-nullish value dynamically.
		if (!t.getProperties().length && !t.getCallSignatures().length && !t.getConstructSignatures().length && !checker.isArrayType(t) && !checker.isTupleType(t)) {
			return true;
		}
	}
	return false;
}

function containsTypeParam(t: ts.Type, seen = new Set<ts.Type>()): boolean {
	if (seen.has(t)) return false;
	seen.add(t);
	if (t.flags & ts.TypeFlags.TypeParameter) return true;
	if (t.isUnionOrIntersection()) return t.types.some((x) => containsTypeParam(x, seen));
	if (ts.getObjectFlags(t) & ts.ObjectFlags.Reference) {
		const args = (t as ts.TypeReference).typeArguments;
		if (args?.some((a) => containsTypeParam(a, seen))) return true;
	}
	return false;
}

function isSignalType(t: ts.Type): boolean {
	const name = t.getSymbol()?.name;
	return name === 'Signal' || name === 'WritableSignal' || name === 'InputSignal' || name === 'ModelSignal';
}

/**
 * Computes `ShapeUsage` for all candidate shapes/interfaces in an app translation.
 * Combines:
 *   1. Translator-recorded seeds (`viewed`, `protocols`, `ordered`, `noted`, `dynamicTypes`, `deserializedTypes`, `flowTypes`).
 *   2. Emitted-code scan over all translated modules & components.
 *   3. Whole-program TypeScript AST escape analysis (allowlist-based).
 *   4. Fixpoint closure over nested shape fields.
 */
export function computeShapeUsage(input: ShapeUsageInput): ShapeUsage {
	const { sourceFiles, checker, candidates, fieldsByShape, emittedCode, scanEmittedCode, resolveType, seed } = input;
	const deserialized = new Set<string>();
	const ordered = new Set<string>();
	const noted = new Set<string>();
	const dynamic = new Set<string>();
	const referenceRequired = new Set<string>();

	const addRefReq = (s: string) => {
		if (candidates.has(s)) referenceRequired.add(s);
	};
	const addDyn = (s: string) => {
		if (candidates.has(s)) {
			dynamic.add(s);
			referenceRequired.add(s);
		}
	};
	const addDeser = (s: string) => {
		if (candidates.has(s)) {
			deserialized.add(s);
			dynamic.add(s);
			referenceRequired.add(s);
		}
	};
	const addOrdered = (s: string) => {
		if (candidates.has(s)) {
			ordered.add(s);
			dynamic.add(s);
			referenceRequired.add(s);
		}
	};
	const addNoted = (s: string) => {
		if (candidates.has(s)) {
			noted.add(s);
			dynamic.add(s);
			referenceRequired.add(s);
		}
	};

	// 1. Apply translator seeds.
	for (const s of seed.viewed) addDeser(s);
	for (const p of seed.protocols) {
		addDeser(p);
		addDeser(`${p}Object`);
	}
	if (candidates.has('EventData')) addDeser('EventData');
	for (const s of seed.forceDynamic ?? []) addDeser(s);
	for (const s of seed.ordered) addOrdered(s);
	for (const s of seed.noted) addNoted(s);
	for (const t of seed.dynamicTypes) for (const s of referencedShapes(t, candidates)) addDyn(s);
	for (const t of seed.flowTypes) for (const s of referencedShapes(t, candidates)) addDyn(s);
	for (const t of seed.deserializedTypes) for (const s of referencedShapes(t, candidates)) addDeser(s);

	// 2. Scan all emitted module & component code for direct deserialization / metatype / ordering hooks.
	const arrayElementDeserIfDynamic = new Set<string>();
	const scanCb: ShapeCodeScanCallbacks = {
		addDeser,
		addOrdered,
		addNoted,
		addArrayElementDeserIfDynamic: (s) => {
			if (candidates.has(s)) arrayElementDeserIfDynamic.add(s);
		},
		referencedShapes: (t) => referencedShapes(t, candidates),
	};
	for (const code of emittedCode) {
		if (code) scanEmittedCode(code, scanCb);
	}

	// 3. Whole-program TypeScript AST escape pass.
	if (candidates.size > 0) {
		const tsTypeCache = new Map<ts.Type, readonly string[]>();
		const shapesOfTsType = (t: ts.Type | undefined): readonly string[] => {
			if (!t) return [];
			const cached = tsTypeCache.get(t);
			if (cached) return cached;
			tsTypeCache.set(t, []);
			const found = new Set<string>();
			if (t.isUnionOrIntersection()) {
				for (const part of t.types) for (const s of shapesOfTsType(part)) found.add(s);
			} else if (t.flags & ts.TypeFlags.Object) {
				if (ts.getObjectFlags(t) & ts.ObjectFlags.Reference) {
					for (const arg of checker.getTypeArguments(t as ts.TypeReference)) {
						for (const s of shapesOfTsType(arg)) found.add(s);
					}
				}
				for (const sig of t.getCallSignatures()) {
					for (const s of shapesOfTsType(sig.getReturnType())) found.add(s);
					for (const p of sig.getParameters()) {
						const pt = p.valueDeclaration ? checker.getTypeAtLocation(p.valueDeclaration) : undefined;
						for (const s of shapesOfTsType(pt)) found.add(s);
					}
				}
				const sym = t.getSymbol();
				if (sym && candidates.has(sym.name)) found.add(sym.name);
				if (!checker.isArrayType(t) && !checker.isTupleType(t) && !isSignalType(t)) {
					const spelled = resolveType(t);
					if (spelled) for (const s of referencedShapes(spelled, candidates)) found.add(s);
					// Walk properties of anonymous/interface object types so shapes nested inside `JSArray<Any?>` fields are discovered.
					if (sym?.valueDeclaration && (ts.isObjectLiteralExpression(sym.valueDeclaration) || ts.isTypeLiteralNode(sym.valueDeclaration) || ts.isInterfaceDeclaration(sym.valueDeclaration))) {
						for (const prop of t.getProperties()) {
							const decl = prop.valueDeclaration ?? prop.declarations?.[0];
							if (decl) for (const s of shapesOfTsType(checker.getTypeAtLocation(decl))) found.add(s);
						}
					}
				}
			}
			const arr = [...found];
			tsTypeCache.set(t, arr);
			return arr;
		};

		const markNode = (n: ts.Node | undefined, alsoDeser = false) => {
			if (!n) return;
			const mark = (t: ts.Type | undefined) => {
				for (const s of shapesOfTsType(t)) {
					if (alsoDeser) addDeser(s);
					else addDyn(s);
				}
			};
			mark(checker.getTypeAtLocation(n));
			if (ts.isExpression(n)) {
				mark(checker.getContextualType(n));
				const inner = ts.skipParentheses(n);
				if (ts.isConditionalExpression(inner)) {
					markNode(inner.whenTrue, alsoDeser);
					markNode(inner.whenFalse, alsoDeser);
				} else if (
					ts.isBinaryExpression(inner) &&
					(inner.operatorToken.kind === ts.SyntaxKind.BarBarToken ||
						inner.operatorToken.kind === ts.SyntaxKind.AmpersandAmpersandToken ||
						inner.operatorToken.kind === ts.SyntaxKind.QuestionQuestionToken ||
						inner.operatorToken.kind === ts.SyntaxKind.CommaToken)
				) {
					if (inner.operatorToken.kind !== ts.SyntaxKind.CommaToken) markNode(inner.left, alsoDeser);
					markNode(inner.right, alsoDeser);
				}
			}
		};

		const markTsType = (t: ts.Type | undefined, alsoDeser = false) => {
			for (const s of shapesOfTsType(t)) {
				if (alsoDeser) addDeser(s);
				else addDyn(s);
			}
		};

		const markCallbackReturns = (fn: ts.ArrowFunction | ts.FunctionExpression, alsoDeser = false) => {
			if (!ts.isBlock(fn.body)) {
				markNode(fn.body, alsoDeser);
				return;
			}
			const walk = (node: ts.Node) => {
				if (node !== fn && ts.isFunctionLike(node)) return;
				if (ts.isReturnStatement(node) && node.expression) markNode(node.expression, alsoDeser);
				ts.forEachChild(node, walk);
			};
			walk(fn.body);
		};

		const markRefReqNode = (n: ts.Node | undefined) => {
			if (!n) return;
			for (const s of shapesOfTsType(checker.getTypeAtLocation(n))) addRefReq(s);
			if (ts.isExpression(n)) {
				for (const s of shapesOfTsType(checker.getContextualType(n))) addRefReq(s);
			}
		};

		const markWriteTarget = (target: ts.Node) => {
			const t = ts.isExpression(target) ? ts.skipParentheses(target) : target;
			if (ts.isPropertyAccessExpression(t) || ts.isElementAccessExpression(t)) {
				markRefReqNode(t.expression);
			} else if (ts.isObjectLiteralExpression(t)) {
				for (const p of t.properties) {
					if (ts.isPropertyAssignment(p)) markWriteTarget(p.initializer);
					else if (ts.isSpreadAssignment(p)) markWriteTarget(p.expression);
				}
			} else if (ts.isArrayLiteralExpression(t)) {
				for (const el of t.elements) {
					if (ts.isSpreadElement(el)) markWriteTarget(el.expression);
					else if (ts.isBinaryExpression(el) && el.operatorToken.kind === ts.SyntaxKind.EqualsToken) markWriteTarget(el.left);
					else if (!ts.isOmittedExpression(el)) markWriteTarget(el);
				}
			}
		};

		const isAssignmentOp = (op: ts.SyntaxKind) => op >= ts.SyntaxKind.FirstAssignment && op <= ts.SyntaxKind.LastAssignment;

		const isNullishOperand = (e: ts.Expression) => {
			const t = checker.getTypeAtLocation(e);
			return !!(t.flags & (ts.TypeFlags.Null | ts.TypeFlags.Undefined | ts.TypeFlags.Void));
		};

		const isWide = (t: ts.Type) => isWideOrUntypedTs(t, checker, resolveType);

		const checkFlow = (expr: ts.Expression | undefined, targetType: ts.Type | undefined) => {
			if (!expr || !targetType) return;
			const inner = ts.skipParentheses(expr);
			if (ts.isObjectLiteralExpression(inner) && !isWide(targetType)) return;
			if (isWide(targetType)) {
				markNode(expr, containsTypeParam(targetType));
				return;
			}
			const src = shapesOfTsType(checker.getTypeAtLocation(expr));
			if ((ts.isArrowFunction(inner) || ts.isFunctionExpression(inner)) && targetType.getCallSignatures().some((cs) => isWide(cs.getReturnType()))) {
				markCallbackReturns(inner);
			}
			if (!src.length) return;
			const dst = shapesOfTsType(targetType);
			if (dst.length !== src.length || src.some((s) => !dst.includes(s))) {
				for (const s of src) addDyn(s);
				for (const s of dst) addDyn(s);
			}
		};

		const isSafeContainerCall = (call: ts.CallExpression | ts.NewExpression): boolean => {
			if (ts.isNewExpression(call)) {
				return ts.isIdentifier(call.expression) && call.expression.text === 'Array';
			}
			if (ts.isIdentifier(call.expression)) {
				return SAFE_SIGNAL_CALLEES.has(call.expression.text) || isSignalType(checker.getTypeAtLocation(call.expression));
			}
			if (ts.isPropertyAccessExpression(call.expression)) {
				const method = call.expression.name.text;
				const recv = checker.getNonNullableType(checker.getTypeAtLocation(call.expression.expression));
				if ((checker.isArrayType(recv) || checker.isTupleType(recv)) && SAFE_ARRAY_MEMBERS.has(method)) return true;
				if (isSignalType(recv) && SAFE_SIGNAL_CALLEES.has(method)) return true;
			}
			return false;
		};

		const visit = (n: ts.Node) => {
			if (ts.isDeleteExpression(n)) {
				const target = ts.skipParentheses(n.expression);
				if (ts.isPropertyAccessExpression(target) || ts.isElementAccessExpression(target)) markNode(target.expression);
				else markNode(target);
			} else if (ts.isForInStatement(n)) {
				markNode(n.expression);
				if (!ts.isVariableDeclarationList(n.initializer)) markWriteTarget(n.initializer);
			} else if (ts.isForOfStatement(n)) {
				if (!ts.isVariableDeclarationList(n.initializer)) markWriteTarget(n.initializer);
				if (ts.isObjectLiteralExpression(n.initializer) || ts.isArrayLiteralExpression(n.initializer)) {
					markNode(n.expression);
				} else if (ts.isVariableDeclarationList(n.initializer)) {
					for (const d of n.initializer.declarations) {
						if (ts.isObjectBindingPattern(d.name) && d.name.elements.some((el) => !!el.dotDotDotToken || (el.propertyName && ts.isComputedPropertyName(el.propertyName)))) {
							markNode(n.expression);
						}
					}
				}
			} else if (ts.isArrayLiteralExpression(n)) {
				const arrT = checker.getTypeAtLocation(n);
				const ctxT = checker.getContextualType(n);
				if (isWide(arrT) || (ctxT && isWide(ctxT))) {
					for (const el of n.elements) markNode(ts.isSpreadElement(el) ? el.expression : el);
				}
			} else if (ts.isElementAccessExpression(n)) {
				const baseT = checker.getNonNullableType(checker.getTypeAtLocation(n.expression));
				const argT = checker.getTypeAtLocation(n.argumentExpression);
				const numericIdx = !!(argT.flags & ts.TypeFlags.NumberLike);
				if (!(numericIdx && (checker.isArrayType(baseT) || checker.isTupleType(baseT)))) {
					markNode(n.expression);
				}
			} else if (ts.isSpreadAssignment(n)) {
				markNode(n.expression);
			} else if (ts.isBindingElement(n)) {
				if (n.initializer) {
					markNode(n.initializer);
					markNode(n.parent);
				}
				if (ts.isObjectBindingPattern(n.parent) && (n.dotDotDotToken || (n.propertyName && ts.isComputedPropertyName(n.propertyName)))) {
					markNode(n.parent);
					if (ts.isVariableDeclaration(n.parent.parent) && n.parent.parent.initializer) markNode(n.parent.parent.initializer);
				}
			} else if (ts.isPropertyAccessExpression(n)) {
				const prop = n.name.text;
				if (OBJECT_PROTO_PROPS.has(prop)) {
					markNode(n.expression);
				} else {
					const recv = checker.getNonNullableType(checker.getTypeAtLocation(n.expression));
					if ((checker.isArrayType(recv) || checker.isTupleType(recv)) && !SAFE_ARRAY_MEMBERS.has(prop)) {
						markNode(n.expression);
					}
				}
			} else if (ts.isPrefixUnaryExpression(n) || ts.isPostfixUnaryExpression(n)) {
				if (n.operator === ts.SyntaxKind.PlusPlusToken || n.operator === ts.SyntaxKind.MinusMinusToken) {
					markWriteTarget(n.operand);
				}
			} else if (ts.isSwitchStatement(n)) {
				markRefReqNode(n.expression);
			} else if (ts.isBinaryExpression(n)) {
				const op = n.operatorToken.kind;
				if (isAssignmentOp(op)) markWriteTarget(n.left);
				if (op === ts.SyntaxKind.InKeyword) {
					markNode(n.right);
				} else if (op === ts.SyntaxKind.InstanceOfKeyword) {
					markNode(n.left);
				} else if (op === ts.SyntaxKind.EqualsToken) {
					const lhs = ts.skipParentheses(n.left);
					if (ts.isObjectLiteralExpression(lhs) || ts.isArrayLiteralExpression(lhs)) {
						markNode(n.right);
					} else {
						checkFlow(n.right, checker.getTypeAtLocation(n.left));
					}
				} else if (op === ts.SyntaxKind.EqualsEqualsToken || op === ts.SyntaxKind.ExclamationEqualsToken) {
					if (!isNullishOperand(n.left) && !isNullishOperand(n.right)) {
						markNode(n.left);
						markNode(n.right);
					}
				} else if (op === ts.SyntaxKind.EqualsEqualsEqualsToken || op === ts.SyntaxKind.ExclamationEqualsEqualsToken) {
					if (!isNullishOperand(n.left) && !isNullishOperand(n.right)) {
						markRefReqNode(n.left);
						markRefReqNode(n.right);
					}
				} else if (
					op !== ts.SyntaxKind.AmpersandAmpersandToken &&
					op !== ts.SyntaxKind.BarBarToken &&
					op !== ts.SyntaxKind.QuestionQuestionToken &&
					op !== ts.SyntaxKind.CommaToken
				) {
					markNode(n.left);
					markNode(n.right);
				}
			} else if (ts.isTemplateSpan(n)) {
				markNode(n.expression);
			} else if (ts.isThrowStatement(n)) {
				markNode(n.expression);
			} else if (ts.isAsExpression(n) || ts.isTypeAssertionExpression(n)) {
				const srcT = checker.getTypeAtLocation(n.expression);
				const dstT = checker.getTypeAtLocation(n);
				checkFlow(n.expression, dstT);
				if (isWide(srcT)) markTsType(dstT, true);
			} else if ((ts.isVariableDeclaration(n) || ts.isPropertyDeclaration(n) || ts.isParameter(n)) && n.initializer) {
				checkFlow(n.initializer, checker.getTypeAtLocation(n));
			} else if (ts.isReturnStatement(n) && n.expression) {
				const fn = findEnclosingFunction(n);
				const sig = fn ? checker.getSignatureFromDeclaration(fn) : undefined;
				if (sig) checkFlow(n.expression, sig.getReturnType());
			} else if (ts.isArrowFunction(n) && !ts.isBlock(n.body)) {
				const sig = checker.getSignatureFromDeclaration(n);
				if (sig) checkFlow(n.body, sig.getReturnType());
			} else if (ts.isPropertyAssignment(n) || ts.isShorthandPropertyAssignment(n)) {
				const lit = n.parent;
				if (ts.isObjectLiteralExpression(lit)) {
					const ctx = checker.getContextualType(lit);
					if (ctx && isWide(ctx)) {
						markNode(ts.isPropertyAssignment(n) ? n.initializer : n.name);
					}
					if (ts.isPropertyAssignment(n) && ts.isFunctionExpression(ts.skipParentheses(n.initializer))) {
						markNode(lit);
					}
				}
			} else if (ts.isMethodDeclaration(n) && ts.isObjectLiteralExpression(n.parent)) {
				// Object literal methods may be called via `jsCallValue(..., this: obj)` which reads/writes fields dynamically via `JSDynamic`.
				const usesThis = (node: ts.Node): boolean => {
					if (node.kind === ts.SyntaxKind.ThisKeyword) return true;
					if (node !== n && (ts.isFunctionDeclaration(node) || ts.isFunctionExpression(node) || ts.isClassLike(node))) return false;
					return !!ts.forEachChild(node, usesThis);
				};
				if (n.body && usesThis(n.body)) markNode(n.parent);
			} else if (ts.isCallExpression(n) || ts.isNewExpression(n)) {
				const sig = checker.getResolvedSignature(n);
				const args = n.arguments ?? [];
				// Identity-based array searches and signal equality (`jsSameValue`) require reference identity.
				if (ts.isPropertyAccessExpression(n.expression)) {
					const method = n.expression.name.text;
					const recv = checker.getNonNullableType(checker.getTypeAtLocation(n.expression.expression));
					if ((checker.isArrayType(recv) || checker.isTupleType(recv)) && (method === 'indexOf' || method === 'lastIndexOf' || method === 'includes')) {
						markRefReqNode(n.expression.expression);
						for (const a of args) markRefReqNode(a);
					} else if (isSignalType(recv) && SAFE_SIGNAL_CALLEES.has(method)) {
						markRefReqNode(n.expression.expression);
						markRefReqNode(n);
						for (const a of args) markRefReqNode(a);
					}
				} else if (ts.isIdentifier(n.expression) && (SAFE_SIGNAL_CALLEES.has(n.expression.text) || isSignalType(checker.getTypeAtLocation(n.expression)))) {
					markRefReqNode(n);
					for (const a of args) markRefReqNode(a);
				}
				if (!sig) {
					for (const a of args) markNode(a, true);
					markNode(n, true);
				} else {
					const safe = isSafeContainerCall(n);
					const params = sig.getParameters();
					const calleeSym = checker.getSymbolAtLocation(n.expression);
					const implDecl = calleeSym?.declarations?.find((d): d is ts.FunctionLikeDeclaration => ts.isFunctionLike(d) && 'body' in d && !!d.body);
					const hasRest = params.length > 0 && !!params[params.length - 1].valueDeclaration && ts.isParameter(params[params.length - 1].valueDeclaration!) && !!(params[params.length - 1].valueDeclaration as ts.ParameterDeclaration).dotDotDotToken;
					for (let i = 0; i < args.length; i++) {
						const arg = args[i];
						if (ts.isSpreadElement(arg)) {
							markNode(arg.expression, !safe);
							continue;
						}
						const p = i < params.length ? params[i] : hasRest ? params[params.length - 1] : undefined;
						if (!p) {
							markNode(arg);
							continue;
						}
						const declParamType = p.valueDeclaration ? checker.getTypeAtLocation(p.valueDeclaration) : undefined;
						if (!safe && declParamType) {
							const isRestParam = hasRest && i >= params.length - 1;
							const elemType = isRestParam && checker.isArrayType(declParamType) ? checker.getTypeArguments(declParamType as ts.TypeReference)[0] : declParamType;
							if (elemType && isWide(elemType)) {
								markNode(arg, containsTypeParam(elemType));
							}
						}
						// Overloaded functions may widen a parameter to `any` in the implementation signature while overloads type it strictly.
						if (!safe && implDecl && i < implDecl.parameters.length) {
							const implP = implDecl.parameters[i];
							const implT = checker.getTypeAtLocation(implP);
							if (isWide(implT)) markNode(arg, containsTypeParam(implT));
						}
						const instParamType = checker.getTypeOfSymbolAtLocation(p, n);
						const isRestParam = hasRest && i >= params.length - 1;
						const expectedType = isRestParam && checker.isArrayType(instParamType) ? checker.getTypeArguments(instParamType as ts.TypeReference)[0] : instParamType;
						if (expectedType) checkFlow(arg, expectedType);
					}
					const decl = sig.getDeclaration();
					const genericDecl = decl && 'typeParameters' in decl && !!decl.typeParameters?.length;
					if (!safe && genericDecl) {
						for (const a of args) markNode(ts.isSpreadElement(a) ? a.expression : a, true);
						for (const ta of n.typeArguments ?? []) markNode(ta, true);
						markNode(n, true);
					}
				}
			}
			ts.forEachChild(n, visit);
		};

		for (const sf of sourceFiles) {
			if (!sf.isDeclarationFile) visit(sf);
		}
	}

	// 4. Structural constraints & fixpoint closure over nested shape fields.
	for (const [name, fields] of fieldsByShape) {
		if (!candidates.has(name)) continue;
		if (fields.some((f) => f.symbol || f.key || f.accessor)) {
			addDeser(name);
		} else if (input.isForcedDynamic?.(name, fields)) {
			addDyn(name);
		}
	}

	for (let changed = true; changed; ) {
		changed = false;
		for (const s of arrayElementDeserIfDynamic) {
			if (dynamic.has(s) && !deserialized.has(s)) {
				deserialized.add(s);
				changed = true;
			}
		}
		for (const s of [...dynamic]) {
			referenceRequired.add(s);
			const fields = fieldsByShape.get(s);
			if (!fields) continue;
			for (const f of fields) {
				for (const c of referencedShapes(f.type, candidates)) {
					if (!dynamic.has(c)) {
						dynamic.add(c);
						referenceRequired.add(c);
						changed = true;
					}
					if (!deserialized.has(c)) {
						deserialized.add(c);
						changed = true;
					}
				}
			}
		}
	}

	// 5. Direct value-type cycle detection: a Swift `struct` cannot directly or optionally contain itself (cycles through reference types like `JSArray<S>` are fine).
	const directValueDeps = new Map<string, string[]>();
	for (const [name, fields] of fieldsByShape) {
		if (!candidates.has(name) || referenceRequired.has(name)) continue;
		const deps: string[] = [];
		for (const f of fields) {
			const stripped = f.type.replace(/[?!]+$/, '');
			if (candidates.has(stripped)) {
				deps.push(stripped);
			} else if (stripped.startsWith('(') && stripped.endsWith(')') && !stripped.includes('->')) {
				for (const c of referencedShapes(stripped, candidates)) deps.push(c);
			}
		}
		if (deps.length) directValueDeps.set(name, deps);
	}
	for (const start of directValueDeps.keys()) {
		const stack = [...(directValueDeps.get(start) ?? [])];
		const visited = new Set<string>();
		while (stack.length) {
			const cur = stack.pop()!;
			if (cur === start) {
				referenceRequired.add(start);
				break;
			}
			if (visited.has(cur) || referenceRequired.has(cur)) continue;
			visited.add(cur);
			for (const next of directValueDeps.get(cur) ?? []) stack.push(next);
		}
	}

	return { deserialized, ordered, noted, dynamic, referenceRequired };
}

function findEnclosingFunction(n: ts.Node): ts.SignatureDeclaration | undefined {
	for (let cur = n.parent; cur; cur = cur.parent) {
		if (ts.isFunctionDeclaration(cur) || ts.isFunctionExpression(cur) || ts.isArrowFunction(cur) || ts.isMethodDeclaration(cur) || ts.isGetAccessorDeclaration(cur)) {
			return cur;
		}
	}
	return undefined;
}

export interface PrepareShapeUsageHost {
	readonly sourceFiles: readonly ts.SourceFile[];
	readonly checker: ts.TypeChecker;
	readonly shapes: { values(): IterableIterator<{ readonly name: string; readonly fields: readonly ShapeFieldLike[] }>; question<T>(f: () => T): T };
	readonly interfaces: ReadonlyMap<string, { readonly file: string; readonly fields?: () => readonly ShapeFieldLike[] }>;
	readonly used: Set<string>;
	readonly protocols: ReadonlySet<string>;
	readonly registerExternalInterfaces: () => void;
	readonly scanEmittedCode: (code: string, cb: ShapeCodeScanCallbacks) => void;
	readonly typeOfTsType: (t: ts.Type) => string;
	readonly isForcedDynamic?: (name: string, fields: readonly ShapeFieldLike[]) => boolean;
	readonly seed: ShapeUsageSeed;
}

/** Pre-resolves all used interfaces and shapes to a fixpoint, then runs `computeShapeUsage` without polluting `shapes` or `used`. */
export function prepareShapeUsage(host: PrepareShapeUsageHost, emittedCode: readonly string[]): ShapeUsage {
	const fieldsByShape = new Map<string, readonly ShapeFieldLike[]>();
	const resolvedInterfaces = new Set<string>();
	for (let more = true; more; ) {
		host.registerExternalInterfaces();
		more = false;
		for (const [name, entry] of host.interfaces) {
			if (resolvedInterfaces.has(name) || !host.used.has(name) || host.protocols.has(name)) continue;
			resolvedInterfaces.add(name);
			if (entry.fields) {
				fieldsByShape.set(name, entry.fields());
				more = true;
			}
		}
	}
	for (const s of host.shapes.values()) {
		fieldsByShape.set(s.name, s.fields);
	}
	const candidates = new Set<string>(fieldsByShape.keys());
	const savedUsed = new Set(host.used);
	const resolveType = (t: ts.Type): string | null => {
		try {
			return host.shapes.question(() => host.typeOfTsType(t));
		} catch {
			return null;
		}
	};
	try {
		return computeShapeUsage({
			sourceFiles: host.sourceFiles,
			checker: host.checker,
			candidates,
			fieldsByShape,
			emittedCode,
			scanEmittedCode: host.scanEmittedCode,
			resolveType,
			isForcedDynamic: host.isForcedDynamic,
			seed: host.seed,
		});
	} finally {
		for (const u of [...host.used]) if (!savedUsed.has(u)) host.used.delete(u);
	}
}

export interface TranslatorShapeHost {
	readonly library?: unknown;
	shapeUsage: ShapeUsage | null;
	readonly sourceFiles: readonly ts.SourceFile[];
	readonly checker: ts.TypeChecker;
	readonly shapes: PrepareShapeUsageHost['shapes'];
	readonly interfaces: PrepareShapeUsageHost['interfaces'];
	readonly used: Set<string>;
	readonly protocols: ReadonlySet<string>;
	readonly viewed: ReadonlySet<string>;
	type(t: ts.Type): string;
}

/** Runs `prepareShapeUsage` on an app translator if not already computed, storing the result on `translator.shapeUsage`. */
export function ensureTranslatorShapeUsage(
	translator: TranslatorShapeHost,
	moduleCodes: readonly string[],
	extraCode: readonly string[],
	registerExternalInterfaces: () => void,
	scanEmittedCode: (code: string, cb: ShapeCodeScanCallbacks) => void,
	seed: Omit<ShapeUsageSeed, 'viewed' | 'protocols'>,
	isForcedDynamic?: (name: string, fields: readonly ShapeFieldLike[]) => boolean,
): void {
	if (translator.library || translator.shapeUsage) return;
	translator.shapeUsage = prepareShapeUsage(
		{
			sourceFiles: translator.sourceFiles,
			checker: translator.checker,
			shapes: translator.shapes,
			interfaces: translator.interfaces,
			used: translator.used,
			protocols: translator.protocols,
			registerExternalInterfaces,
			scanEmittedCode,
			typeOfTsType: (t) => translator.type(t),
			isForcedDynamic,
			seed: { ...seed, viewed: translator.viewed, protocols: translator.protocols },
		},
		[...moduleCodes, ...extraCode],
	);
}
