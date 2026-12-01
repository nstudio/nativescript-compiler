import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import ts from 'typescript';
import { flattenStringConcat, planArithmetic, planEquality, planLogicalAssign, planNullishCoalesce, planRelational, planUnary, typeofComparison } from '../../src/semantics/lower.ts';
import { CodeMarks, emitted, exprText, markedExpr, pureExpr } from '../../src/semantics/marks.ts';
import { isGivenNullSignalValue } from '../../src/semantics/signals.ts';
import { erasesTypeParameter } from '../../src/semantics/conversion.ts';

const K = ts.SyntaxKind;

/** The function declarations of `source` by name, with the checker of a program holding only it. */
function functions(source: string): { checker: ts.TypeChecker; fn: (name: string) => ts.FunctionDeclaration } {
	const file = '/case.ts';
	const host = ts.createCompilerHost({ target: ts.ScriptTarget.ES2022, noLib: true });
	const read = host.getSourceFile;
	host.getSourceFile = (name, version, ...rest) => (name === file ? ts.createSourceFile(file, source, ts.ScriptTarget.ES2022, true) : read.call(host, name, version, ...rest));
	const program = ts.createProgram([file], { target: ts.ScriptTarget.ES2022, noLib: true }, host);
	const sf = program.getSourceFile(file)!;
	return { checker: program.getTypeChecker(), fn: (name) => sf.statements.find((s): s is ts.FunctionDeclaration => ts.isFunctionDeclaration(s) && s.name?.text === name)! };
}

describe('semantics/lower', () => {
	it('plans relational operators into string, dynamic, or numeric forms', () => {
		assert.deepEqual(planRelational(K.LessThanToken, true, true, false), { kind: 'string', op: '<' });
		assert.deepEqual(planRelational(K.GreaterThanEqualsToken, false, false, true), { kind: 'dynamic', op: '>=' });
		assert.deepEqual(planRelational(K.LessThanEqualsToken, false, false, false), { kind: 'numeric', op: '<=' });
		assert.equal(planRelational(K.PlusToken, false, false, false), null);
	});

	it('plans arithmetic and compound assignment operators', () => {
		assert.deepEqual(planArithmetic(K.PlusToken, true, false, false, false), { kind: 'concat', assigns: false });
		assert.deepEqual(planArithmetic(K.PlusToken, false, false, true, false), { kind: 'dynamicAdd', assigns: false });
		assert.deepEqual(planArithmetic(K.PlusEqualsToken, true, false, false, false), { kind: 'concat', assigns: true });
		assert.deepEqual(planArithmetic(K.AsteriskAsteriskToken, false, false, false, false), { kind: 'numeric', op: '**', assigns: false });
		assert.equal(planArithmetic(K.AmpersandToken, false, false, false, false), null);
	});

	it('plans logical assignments and unary operators', () => {
		assert.deepEqual(planLogicalAssign(K.QuestionQuestionEqualsToken), { kind: 'logicalAssign', op: '??=' });
		assert.deepEqual(planLogicalAssign(K.BarBarEqualsToken), { kind: 'logicalAssign', op: '||=' });
		assert.equal(planLogicalAssign(K.EqualsToken), null);
		assert.deepEqual(planUnary(K.MinusToken, true), { kind: 'negate', bigInt: true });
		assert.deepEqual(planUnary(K.TildeToken, false), { kind: 'bitNot', bigInt: false });
		assert.equal(planUnary(K.PlusPlusToken, false), null);
	});

	it('flattens string concatenation chains while preserving numeric subexpressions', () => {
		const sf = ts.createSourceFile('t.ts', "const x = ('item' + (a + b) + ';' + n);", ts.ScriptTarget.ES2022, true);
		const expr = ((sf.statements[0] as ts.VariableStatement).declarationList.declarations[0].initializer)!;
		const isStr = (e: ts.Expression): boolean => {
			const inner = ts.skipParentheses(e);
			if (ts.isStringLiteral(inner)) return true;
			if (ts.isBinaryExpression(inner) && inner.operatorToken.kind === K.PlusToken) return isStr(inner.left) || isStr(inner.right);
			return false;
		};
		const parts = flattenStringConcat(expr, isStr).map((p) => p.getText(sf));
		assert.deepEqual(parts, ["'item'", '(a + b)', "';'", 'n']);
	});

	it('plans equality, nullish coalescing, and typeof comparisons', () => {
		assert.deepEqual(planEquality(K.EqualsEqualsEqualsToken, false, false, false, false), { kind: 'strict', negated: false, mode: 'direct' });
		assert.deepEqual(planEquality(K.ExclamationEqualsEqualsToken, true, false, false, false), { kind: 'strict', negated: true, mode: 'dynamic' });
		assert.deepEqual(planEquality(K.EqualsEqualsToken, false, false, false, true), { kind: 'loose', negated: false, mode: 'nullish' });
		assert.deepEqual(planEquality(K.ExclamationEqualsToken, false, false, false, false), { kind: 'loose', negated: true, mode: 'dynamic' });
		assert.equal(planEquality(K.LessThanToken, false, false, false, false), null);

		assert.deepEqual(planNullishCoalesce(true, false), { kind: 'dynamic' });
		assert.deepEqual(planNullishCoalesce(false, true), { kind: 'optional' });
		assert.deepEqual(planNullishCoalesce(false, false), { kind: 'identity' });

		const sf = ts.createSourceFile('t.ts', "const a = typeof x === 'string'; const b = 'number' !== typeof y; const c = x === 'string';", ts.ScriptTarget.ES2022, true);
		const exprAt = (i: number) => ((sf.statements[i] as ts.VariableStatement).declarationList.declarations[0].initializer)! as ts.BinaryExpression;
		const cmpA = typeofComparison(exprAt(0));
		assert.equal(cmpA?.tag, 'string');
		assert.equal(cmpA?.negated, false);
		assert.equal(cmpA?.strict, true);
		assert.equal(cmpA?.operand.getText(sf), 'x');

		const cmpB = typeofComparison(exprAt(1));
		assert.equal(cmpB?.tag, 'number');
		assert.equal(cmpB?.negated, true);
		assert.equal(cmpB?.operand.getText(sf), 'y');

		assert.equal(typeofComparison(exprAt(2)), null);
	});
});

describe('semantics/marks EmittedExpr', () => {
	it('constructs and bridges structured EmittedExpr values through CodeMarks', () => {
		const marks = new CodeMarks();
		const p = pureExpr('x');
		assert.equal(marks.emit(p), 'x');
		assert.equal(marks.isPure('x'), true);
		assert.equal(exprText(p), 'x');
		assert.equal(exprText('raw'), 'raw');

		const m = markedExpr('o.a', { op: 'member', of: emitted('o', { pure: true }), name: 'a' });
		marks.emit(m);
		assert.equal(marks.read(m).mark?.op, 'member');
		assert.equal(marks.read('o.a').mark?.op, 'member');
		assert.equal(marks.isPath('o.a'), false);
		marks.pureCode('o');
		assert.equal(marks.isPath('o.a'), true);
	});
});

describe('semantics regressions (alpha.18)', () => {
	it('isGivenNullSignalValue handles synthesized nodes without a parent', () => {
		const synthetic = ts.factory.createIdentifier('templateSelector');
		assert.equal(synthetic.parent, undefined);
		assert.equal(
			isGivenNullSignalValue(
				synthetic,
				() => undefined,
				() => true,
			),
			false,
		);
	});

	it('erasesTypeParameter erases type parameters used only in this-typed function parameters under structural erasure', () => {
		const { checker, fn } = functions('function wrap<T extends Style>(cssName: string, set: (this: T, value: unknown) => void): (this: T, value: unknown) => void { return set; }');
		const tp = fn('wrap').typeParameters![0];
		assert.equal(erasesTypeParameter(tp, { structuralGenericsErased: true }, checker), true);
		assert.equal(erasesTypeParameter(tp, { structuralGenericsErased: false }, checker), false);
	});

	it('erasesTypeParameter erases type parameters named only as arguments of the program\'s own object types or in untyped unions', () => {
		const { checker, fn } = functions(`
			type Entry<K, V> = { key: K; value: V };
			interface Pair<A> { first: A }
			class Box<T> { constructor(readonly value: T) {} }
			type Maybe<T> = T | null;
			function show<K, V>(e: Entry<K, V>, p: Pair<K>[] | undefined): void {}
			function both<K, V>(e: Entry<K, V>, key: K): void {}
			function held<K, V>(b: Box<Entry<K, V>>, m: Maybe<V>): void {}
			function either<K, V>(e: Entry<K, V> | K, v: V | string | undefined, k: K[] | null): void {}
		`);
		const erased = (name: string) => fn(name).typeParameters!.map((tp) => [false, true].map((structural) => erasesTypeParameter(tp, { structuralGenericsErased: structural }, checker)));
		assert.deepEqual(erased('show'), [[true, true], [true, true]]);
		assert.deepEqual(erased('both'), [[false, false], [true, true]]);
		assert.deepEqual(erased('held'), [[true, true], [false, false]]);
		assert.deepEqual(erased('either'), [[false, false], [true, true]]);
	});

	it('erasesTypeParameter erases every type parameter of a function literal under structural erasure', () => {
		const { checker, fn } = functions(`
			class Named { name = ''; }
			function host(): void {
				const same = <V>(b: { value: V }, d: V): boolean => b.value === d;
				const pick = function <V extends Named>(a: V, b: V): V { return a; };
			}
		`);
		const literals: ts.SignatureDeclaration[] = [];
		const visit = (n: ts.Node): void => {
			if (ts.isArrowFunction(n) || ts.isFunctionExpression(n)) literals.push(n);
			ts.forEachChild(n, visit);
		};
		visit(fn('host'));
		assert.equal(literals.length, 2);
		for (const literal of literals) {
			const tp = literal.typeParameters![0];
			assert.equal(erasesTypeParameter(tp, { structuralGenericsErased: true }, checker), true);
			assert.equal(erasesTypeParameter(tp, { structuralGenericsErased: false }, checker), false);
		}
	});
});
