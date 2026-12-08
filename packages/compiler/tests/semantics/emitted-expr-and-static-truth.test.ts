import test from 'node:test';
import assert from 'node:assert/strict';
import ts from 'typescript';
import { CodeMarks, emitted } from '../../src/semantics/marks.ts';
import { staticCondition } from '../../src/semantics/static-truth.ts';

function parseExpr(source: string): ts.Expression {
	const sf = ts.createSourceFile('test.ts', `const __x = (${source});`, ts.ScriptTarget.ES2022, true);
	const decl = (sf.statements[0] as ts.VariableStatement).declarationList.declarations[0];
	return (decl.initializer as ts.ParenthesizedExpression).expression;
}

test('CodeMarks tracks nullable and op metadata without string-sniffing', () => {
	const marks = new CodeMarks();
	const guarded = marks.emit(emitted('jsUnlessNullish(x) { jsFunction0<Unit>(it) }', { nullable: true, mark: { op: 'unlessNullish' } }));
	assert.equal(marks.isNullableCode(guarded), true);
	assert.equal(marks.isOp(guarded, 'unlessNullish'), true);
	assert.equal(marks.isOp(guarded, 'identity'), false);

	const id = marks.marked('jsIdentity(obj)', { op: 'identity' });
	assert.equal(marks.isOp(id, 'identity'), true);
	assert.equal(marks.isNullableCode(id), false);

	const plain = marks.nullableCode('fn?.let { it }');
	assert.equal(marks.isNullableCode(plain), true);
	assert.equal(marks.read(plain).nullable, true);
});

test('staticCondition folds literals, negations, string comparisons, typeof, and short-circuit logic', () => {
	const baseHooks = {
		harmless: (e: ts.Expression) => ts.isIdentifier(e) || ts.isTypeOfExpression(e),
		knownTypeof: (t: ts.TypeOfExpression) => (ts.isIdentifier(t.expression) && t.expression.text === 's' ? 'string' : null),
		neverNullish: () => undefined,
	};

	assert.equal(staticCondition(parseExpr('true'), baseHooks), true);
	assert.equal(staticCondition(parseExpr('!false'), baseHooks), true);
	assert.equal(staticCondition(parseExpr("'ios' === 'ios'"), baseHooks), true);
	assert.equal(staticCondition(parseExpr("'ios' === 'android'"), baseHooks), false);
	assert.equal(staticCondition(parseExpr("typeof s === 'string'"), baseHooks), true);
	assert.equal(staticCondition(parseExpr("typeof s !== 'number'"), baseHooks), true);
	assert.equal(staticCondition(parseExpr('x && false'), baseHooks), false);
	assert.equal(staticCondition(parseExpr('sideEffect() && false'), baseHooks), undefined);
	assert.equal(staticCondition(parseExpr('x || true'), baseHooks), true);
	assert.equal(staticCondition(parseExpr('false && sideEffect()'), baseHooks), false);
});
