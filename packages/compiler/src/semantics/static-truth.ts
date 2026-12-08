// Shared compile-time truthiness decider for conditions (`if`, `?:`, `&&`, `||`, `!`).
// Replaces per-backend AST walkers (`swift/type-tests.ts` `staticTypeof`, `kotlin/type-tests.ts` `staticTruth`)
// while delegating platform/representation-specific leaf checks (`knownTypeof`, `neverNullish`, `alwaysInstance`).
import ts from 'typescript';

export interface StaticConditionHooks {
	/** Constant value from reachability / bundler defines, if decided. */
	readonly constant?: (e: ts.Expression) => boolean | undefined;
	/** Whether evaluating `e` has no observable side effects (so `e && false` or `e || true` can fold). */
	readonly harmless: (e: ts.Expression) => boolean;
	/** For `typeof x`, returns the statically known typeof string (e.g. `'string'`, `'undefined'`), or null. */
	readonly knownTypeof: (e: ts.TypeOfExpression) => string | null;
	/** For `x == null` / `x !== undefined`, returns the statically known boolean result, or undefined. */
	readonly neverNullish: (e: ts.BinaryExpression) => boolean | undefined;
	/** For `x instanceof C`, returns true when the check is guaranteed true at compile time. */
	readonly alwaysInstance?: (e: ts.BinaryExpression) => boolean;
}

const K = ts.SyntaxKind;
const EQ_OPS = new Set([K.EqualsEqualsEqualsToken, K.EqualsEqualsToken]);
const NEQ_OPS = new Set([K.ExclamationEqualsEqualsToken, K.ExclamationEqualsToken]);

/**
 * Evaluates a condition statically when its truth value is fixed at compile time, or returns `undefined`.
 */
export function staticCondition(expr: ts.Expression, hooks: StaticConditionHooks): boolean | undefined {
	const fromConst = hooks.constant?.(expr);
	if (fromConst !== undefined) return fromConst;
	const e = ts.skipOuterExpressions(expr, ts.OuterExpressionKinds.Parentheses);
	if (e.kind === K.TrueKeyword) return true;
	if (e.kind === K.FalseKeyword) return false;
	if (ts.isPrefixUnaryExpression(e) && e.operator === K.ExclamationToken) {
		const inner = staticCondition(e.operand, hooks);
		return inner === undefined ? undefined : !inner;
	}
	if (!ts.isBinaryExpression(e)) return undefined;
	const op = e.operatorToken.kind;
	if (op === K.AmpersandAmpersandToken || op === K.BarBarToken) {
		const decisive = op === K.BarBarToken;
		const left = staticCondition(e.left, hooks);
		if (left === decisive) return decisive;
		if (left !== undefined) return staticCondition(e.right, hooks);
		const right = staticCondition(e.right, hooks);
		return right === decisive && hooks.harmless(e.left) ? decisive : undefined;
	}
	if (op === K.InstanceOfKeyword) {
		return hooks.alwaysInstance?.(e) ? true : undefined;
	}
	const isEq = EQ_OPS.has(op);
	const isNeq = NEQ_OPS.has(op);
	if (!isEq && !isNeq) return undefined;
	const a = ts.skipOuterExpressions(e.left, ts.OuterExpressionKinds.Parentheses);
	const b = ts.skipOuterExpressions(e.right, ts.OuterExpressionKinds.Parentheses);
	if (ts.isStringLiteral(a) && ts.isStringLiteral(b)) return (a.text === b.text) === isEq;
	const absent = hooks.neverNullish(e);
	if (absent !== undefined) return absent;
	const [t, lit] = ts.isTypeOfExpression(a) && ts.isStringLiteralLike(b) ? [a, b] : ts.isTypeOfExpression(b) && ts.isStringLiteralLike(a) ? [b, a] : [null, null];
	if (!t || !lit) return undefined;
	const known = hooks.knownTypeof(t);
	if (known === null) return undefined;
	const same = known === lit.text;
	return isEq ? same : !same;
}
