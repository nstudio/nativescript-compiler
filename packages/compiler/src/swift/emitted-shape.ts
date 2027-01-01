// Unified Swift emitted-shape tracking: single source of truth for whether an emitted Swift expression is
// non-optional (`present`), `T?` (`optional`), `T!` (`iuo`), `JSNullish<T>` (`nullish`), or `Any?` (`any`),
// and whether its Swift representation is a value, concrete class, object shape view, protocol, or function.
import ts from 'typescript';
import type { Translator } from './translator.ts';
import { hasTopLevelArrow, isFunctionType, isNullish, isOptional, optionalType, refersTo, swiftString, RT } from './syntax.ts';
import type { SwiftPresence, SwiftShape, SwiftValueKind } from './marks.ts';
import { nullishField } from '../semantics/placement.ts';
import { isUntyped, spelledType } from '../semantics/types.ts';

const PRIMITIVE_SWIFT_VALUES = new Set(['String', 'Double', 'Bool', 'Void', 'Int', 'Never']);

export const emittedShapeMethods = {
	/** Classifies a spelled Swift type string into its emitted presence and value kind. */
	swiftTypeShape(this: Translator, swiftType: string): SwiftShape {
		const trimmed = swiftType.trim();
		if (!trimmed || isUntyped(spelledType(trimmed))) {
			return { presence: 'any', kind: 'value', baseType: 'Any' };
		}
		const nullish = /^JSNullish<(.+)>[?!]?$/.exec(trimmed);
		if (nullish) {
			const inner = this.swiftTypeShape(nullish[1]);
			return { presence: 'nullish', kind: inner.kind, baseType: inner.baseType };
		}
		const presence: SwiftPresence = trimmed.endsWith('!') ? 'iuo' : isOptional(trimmed) ? 'optional' : 'present';
		const base = trimmed.replace(/[?!]$/, '');
		const unwrappedParen = base.startsWith('(') && base.endsWith(')') && hasTopLevelArrow(base.slice(1, -1)) ? base.slice(1, -1) : base;
		let kind: SwiftValueKind;
		if (isFunctionType(unwrappedParen) || hasTopLevelArrow(unwrappedParen)) {
			kind = 'function';
		} else if (this.protocols.has(base)) {
			kind = 'protocol';
		} else if (this.isObjectShape(base)) {
			kind = 'shape';
		} else if (/^[A-Z]\w*(<.*>)?$/.test(base) && !PRIMITIVE_SWIFT_VALUES.has(base)) {
			kind = 'class';
		} else {
			kind = 'value';
		}
		return { presence, kind, baseType: base };
	},

	/** Actual emitted Swift shape of a parameter declaration (mirrors `params` / `paramType`). */
	emittedParamShape(this: Translator, p: ts.ParameterDeclaration): SwiftShape {
		const shape = this.swiftTypeShape(this.paramType(p));
		if (shape.presence !== 'present') return shape;
		if (p.questionToken || p.initializer || this.states.mayBeNull(p) || this.optionalWidened(p) || this.isOptionalDiParam(p)) {
			const presence: SwiftPresence = this.states.mayBeNull(p) && !this.lenient && !p.questionToken && !p.initializer ? 'iuo' : 'optional';
			return { ...shape, presence };
		}
		return shape;
	},

	/** Actual emitted Swift shape of a variable declaration (mirrors `declarations.ts` `deferred`, `undefinedVars`, `nullishHeld`, and `lenientRef`). */
	emittedVarShape(this: Translator, d: ts.VariableDeclaration): SwiftShape {
		if (!ts.isIdentifier(d.name)) return this.swiftTypeShape(this.typeOf(d.name));
		const sym = this.resolve(d.name);
		const t = this.typeOf(d.name);
		if (this.states.nullishHeld(d)) {
			const base = this.swiftTypeShape(t);
			return { ...base, presence: 'nullish' };
		}
		const undef = sym ? this.undefinedVars.get(sym) : undefined;
		if (undef) return this.swiftTypeShape(undef);
		if (!d.initializer) {
			if ((this.lenient || this.lenientApp) && !isOptional(t) && !isUntyped(spelledType(t)) && this.zero(t) !== null) {
				return this.swiftTypeShape(optionalType(t));
			}
			const deferred = !!d.exclamationToken || isOptional(t) || this.zero(t) === null ? this.deferred(t) : t;
			return this.swiftTypeShape(deferred.replace(/\s*=.*$/, ''));
		}
		const initBare = ts.skipOuterExpressions(d.initializer);
		if ((ts.isArrowFunction(initBare) || ts.isFunctionExpression(initBare)) && sym && refersTo(initBare, sym, this.checker)) {
			return this.swiftTypeShape(this.deferred(t).replace(/\s*=.*$/, ''));
		}
		if (this.lenient && this.lenientRef(t) !== t) {
			return this.swiftTypeShape(this.lenientRef(t));
		}
		return this.swiftTypeShape(t);
	},

	/**
	 * Single source of truth for the actual emitted Swift shape of `e` (accounting for parameter/variable emission,
	 * `JSNullish<T>` storage, optional properties/chains, and lenient/plugin/library nullability).
	 */
	emittedShapeOf(this: Translator, e: ts.Expression): SwiftShape {
		const bare = ts.skipOuterExpressions(e, ts.OuterExpressionKinds.Parentheses);
		if (isNullish(bare)) return { presence: 'any', kind: 'value', baseType: 'Any' };
		if (ts.isNonNullExpression(bare) && this.lenient && this.lenientRef(this.typeOf(bare)) !== this.typeOf(bare)) {
			return this.emittedShapeOf(bare.expression);
		}
		if (this.states.nullishRead(bare) || nullishField(this, bare)) {
			const base = this.swiftTypeShape(this.typeOf(bare));
			return { ...base, presence: 'nullish' };
		}
		if (ts.isIdentifier(bare)) {
			const decl = this.resolve(bare)?.valueDeclaration;
			if (decl && ts.isParameter(decl)) {
				const paramShape = this.emittedParamShape(decl);
				// A non-optional function parameter in Swift (including library mode) stays `present` even when `loose()` is true for non-strict refs in general.
				if (paramShape.kind === 'function') return paramShape;
				if (paramShape.presence === 'present' && (this.mayGiveUndefined(bare) || this.optionalResult(bare))) {
					return { ...paramShape, presence: 'optional' };
				}
				if (paramShape.presence === 'present' && this.loose(bare)) {
					return { ...paramShape, presence: 'iuo' };
				}
				return paramShape;
			}
			if (decl && ts.isVariableDeclaration(decl)) {
				const varShape = this.emittedVarShape(decl);
				if (varShape.presence !== 'present') return varShape;
				if (this.mayGiveUndefined(bare) || this.optionalResult(bare)) {
					return { ...varShape, presence: 'optional' };
				}
				if (varShape.kind !== 'function' && this.loose(bare)) {
					return { ...varShape, presence: 'iuo' };
				}
				return varShape;
			}
		}
		if (ts.isPropertyAccessExpression(bare)) {
			const decl = this.resolve(bare.name)?.valueDeclaration;
			const declaredType = this.declaredTypeOf(bare) ?? this.typeOf(bare);
			const shape = this.swiftTypeShape(declaredType);
			const propOptional = !!(decl && (ts.isPropertyDeclaration(decl) || ts.isPropertySignature(decl)) && decl.questionToken);
			if (bare.questionDotToken || propOptional || this.states.heldOptional(bare)) {
				return shape.presence === 'present' ? { ...shape, presence: 'optional' } : shape;
			}
			if (shape.kind === 'function') {
				if (
					shape.presence === 'present' &&
					this.lenient &&
					decl &&
					(ts.isPropertyDeclaration(decl) || ts.isPropertySignature(decl) || ts.isPropertyAssignment(decl) || ts.isShorthandPropertyAssignment(decl) || ts.isGetAccessorDeclaration(decl) || (ts.isParameter(decl) && !!ts.getModifiers(decl)?.length)) &&
					this.lenientRef(declaredType) !== declaredType
				) {
					return { ...shape, presence: 'optional' };
				}
				return shape;
			}
			if (shape.presence === 'present' && (this.mayGiveUndefined(bare) || this.optionalResult(bare))) {
				return { ...shape, presence: 'optional' };
			}
			if (shape.presence === 'present' && this.loose(bare)) {
				return { ...shape, presence: 'iuo' };
			}
			return shape;
		}
		const base = this.swiftTypeShape(this.typeOf(bare));
		if (base.presence !== 'present') return base;
		if (this.mayGiveUndefined(bare) || this.optionalResult(bare)) {
			return { ...base, presence: 'optional' };
		}
		if (this.loose(bare)) {
			return { ...base, presence: 'iuo' };
		}
		return base;
	},

	/**
	 * Whether a parenthesized assignment `(x = rhs)` whose target `x` is held as `T?` can safely unwrap
	 * `x!` to return `T`: only when `rhs` has a guaranteed `'present'` emitted Swift shape.
	 */
	canUnwrapAssignedValue(this: Translator, a: ts.BinaryExpression, leftType: string, exprType: string): boolean {
		if (leftType !== optionalType(exprType) || isUntyped(spelledType(exprType)) || exprType === 'Void') return false;
		// `(action = actions.shift()!)`, `(action = actions[0])`, `(x = y = null!)`: compile-time non-null
		// assertions and element reads do not guarantee non-nil at runtime in JS; unwrapping `action!` traps.
		const mayBeAbsentAtRuntime = (x: ts.Expression): boolean => {
			const b = ts.skipOuterExpressions(x, ts.OuterExpressionKinds.Parentheses);
			if (ts.isNonNullExpression(b) || ts.isAsExpression(b) || ts.isTypeAssertionExpression(b)) {
				return this.emittedShapeOf(b.expression).presence !== 'present';
			}
			if (ts.isElementAccessExpression(b)) return true;
			if (ts.isBinaryExpression(b) && b.operatorToken.kind === ts.SyntaxKind.EqualsToken) return mayBeAbsentAtRuntime(b.right);
			return false;
		};
		if (mayBeAbsentAtRuntime(a.right)) return false;
		const rhs = this.emittedShapeOf(a.right);
		return rhs.presence === 'present' && !this.loose(a.right);
	},

	/**
	 * Whether an optional-call callee `fn?.(...)` is emitted by Swift as a non-optional function value
	 * (where Swift forbids `?(...)` and requires a plain call `(...)`).
	 */
	isPresentCallable(this: Translator, callee: ts.Expression): boolean {
		if (!ts.isIdentifier(callee) && !ts.isPropertyAccessExpression(callee)) return false;
		if (ts.isIdentifier(callee)) {
			const decl = this.resolve(callee)?.valueDeclaration;
			if (!decl || !ts.isParameter(decl)) return false;
		}
		if (!isFunctionType(this.typeOf(callee))) return false;
		const shape = this.emittedShapeOf(callee);
		return shape.presence === 'present' && shape.kind === 'function';
	},

	/**
	 * Whether an optional-chain member access `e` continues an optional receiver without forcing a check.
	 */
	canContinueOptionalChain(this: Translator, e: ts.PropertyAccessExpression, target: ts.Expression): boolean {
		return !e.questionDotToken && ts.isOptionalChain(e) && this.continuesOptional(target) && this.looseReceiverKey(target) === null;
	},

	/**
	 * Emits a typed receiver cast when `target` is held untyped (`Any?` or `__this`) in Swift but TypeScript
	 * narrowed it to `targetBase`. Dispatches by `SwiftShape.kind`:
	 * - `'shape'` / `'protocol'` -> preserves view conversion via `this.expr(target)` + `jsFlat(...)`
	 * - `'class'` -> unwraps concrete instance via `jsIdentity(jsFlat(...))`
	 * Returns `null` when `target` is not an untyped receiver narrowed to a concrete type.
	 */
	emitUntypedReceiverCast(
		this: Translator,
		target: ts.Expression,
		targetBase: string,
		memberName: string,
		opts: { optional: boolean; checked: boolean; setting?: boolean; trailingQuestion?: boolean },
	): string | null {
		const targetShape = this.swiftTypeShape(targetBase);
		if (targetShape.kind !== 'class' && targetShape.kind !== 'shape' && targetShape.kind !== 'protocol') return null;
		const targetBare = ts.skipOuterExpressions(target);
		const isUntypedThis = targetBare.kind === ts.SyntaxKind.ThisKeyword && this.expr(targetBare).replace(/!$/, '') === '__this';
		const declaredUntyped = isUntyped(spelledType(this.declaredTypeOf(target) ?? ''));
		if (!declaredUntyped && !isUntypedThis) return null;

		const isView = targetShape.kind === 'shape' || targetShape.kind === 'protocol';
		const rawExpr = isUntypedThis
			? '__this'
			: !isView && ts.isIdentifier(targetBare) && !this.subst.has(targetBare) && declaredUntyped
				? this.refName(targetBare)
				: this.expr(target);

		// Swift generics (`JSArray<T>`, `JSRecord<T>`) are invariant: a `JSArray<Observable>` traps on
		// `as! JSArray<Any?>` and fails `as? JSArray<Any?>`. Route through `jsArrayFrom`/`jsArrayOrNil`
		// (which returns a zero-copy live untyped view for any `JSArray<T>`) and `jsRecordOf`/`jsRecordOrNil`.
		if (targetBase === 'JSArray<Any?>' || targetBase === 'JSRecord<Any?>') {
			const isArr = targetBase === 'JSArray<Any?>';
			const fromFn = isArr ? RT.jsArrayFrom : RT.jsRecordOf;
			const orNilFn = isArr ? RT.jsArrayOrNil : RT.jsRecordOrNil;
			if (opts.optional) {
				const cast = `${orNilFn}(${rawExpr}, as: ${targetBase}.self, { $0 })${opts.trailingQuestion ? '?' : ''}`;
				return this.marks.shaped(cast, { presence: 'optional', kind: targetShape.kind, baseType: targetBase });
			}
			if (opts.checked) {
				const keyArg = opts.setting ? `setting: ${swiftString(memberName)}` : swiftString(memberName);
				return this.marks.shaped(this.marks.helper('jsUnwrap', `${orNilFn}(${rawExpr}, as: ${targetBase}.self, { $0 })`, `, ${keyArg}`), {
					presence: 'present',
					kind: targetShape.kind,
					baseType: targetBase,
				});
			}
			return this.marks.shaped(`${fromFn}(${rawExpr}, as: ${targetBase}.self, { $0 })`, {
				presence: 'present',
				kind: targetShape.kind,
				baseType: targetBase,
			});
		}

		const flatExpr = isView ? `${RT.jsFlat}(${rawExpr})` : `${RT.jsIdentity}(${RT.jsFlat}(${rawExpr}))`;
		if (opts.optional) {
			const cast = opts.trailingQuestion ? `(${flatExpr} as? ${targetBase})?` : `(${flatExpr} as? ${targetBase})`;
			return this.marks.shaped(cast, { presence: 'optional', kind: targetShape.kind, baseType: targetBase });
		}
		if (opts.checked) {
			const keyArg = opts.setting ? `setting: ${swiftString(memberName)}` : swiftString(memberName);
			return this.marks.shaped(this.marks.helper('jsUnwrap', `(${flatExpr} as? ${targetBase})`, `, ${keyArg}`), {
				presence: 'present',
				kind: targetShape.kind,
				baseType: targetBase,
			});
		}
		return this.marks.shaped(`(${flatExpr} as! ${targetBase})`, {
			presence: 'present',
			kind: targetShape.kind,
			baseType: targetBase,
		});
	},
};
