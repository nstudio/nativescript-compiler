// Whether a JavaScript number is whole wherever it runs, which picks the Java overload it takes (overloads.ts): a value
// that may have a fraction takes a double, as JavaScript holds every number.
import ts from 'typescript';
import { isLibDeclaration } from '../../semantics/ast.ts';

const K = ts.SyntaxKind;
const WHOLE_MATH = new Set(['floor', 'ceil', 'round', 'trunc', 'clz32', 'imul']);
const WHOLE_OF_WHOLE_MATH = new Set(['abs', 'min', 'max', 'sign']);
/** Members of the library's own types whose number is a count or an index. */
const WHOLE_MEMBERS = new Set(['length', 'size', 'byteLength', 'byteOffset', 'indexOf', 'lastIndexOf', 'findIndex', 'findLastIndex', 'search']);
const WHOLE_ASSIGNMENTS = new Set([K.EqualsToken, K.PlusEqualsToken, K.MinusEqualsToken, K.AsteriskEqualsToken, K.PercentEqualsToken, K.BarEqualsToken, K.AmpersandEqualsToken, K.CaretEqualsToken, K.LessThanLessThanEqualsToken, K.GreaterThanGreaterThanEqualsToken, K.GreaterThanGreaterThanGreaterThanEqualsToken]);

/** A value a name is given: an expression, one keeping it whole (`++`), or one the program cannot see (`unknown`). */
type Write = ts.Expression | 'kept' | 'unknown';

export class Integrality {
	private writes: Map<ts.Symbol, Write[]> | null = null;
	private readonly known = new Map<ts.Symbol, boolean>();
	private readonly active = new Set<ts.Symbol>();
	private readonly own: ReadonlySet<ts.SourceFile>;
	private readonly checker: ts.TypeChecker;
	private readonly files: readonly ts.SourceFile[];
	/** A Java member read or call that returns a Java integer; null where `e` is no Java member. */
	private readonly javaWhole: (e: ts.Expression) => boolean | null;

	constructor(checker: ts.TypeChecker, files: readonly ts.SourceFile[], javaWhole: (e: ts.Expression) => boolean | null) {
		this.checker = checker;
		this.files = files;
		this.javaWhole = javaWhole;
		this.own = new Set(files);
	}

	/**
	 * An integer literal or literal type, a bitwise result, a whole function of whole numbers, a count or index, a Java
	 * integer, or a name, field, getter or function every value of which is one of those.
	 */
	whole(e: ts.Expression, depth = 0): boolean {
		while (ts.isParenthesizedExpression(e) || ts.isAsExpression(e) || ts.isTypeAssertionExpression(e) || ts.isNonNullExpression(e) || ts.isSatisfiesExpression(e)) e = e.expression;
		if (depth > 12) return false;
		const type = this.checker.getTypeAtLocation(e);
		const parts = type.isUnion() ? type.types : [type];
		if (parts.every((p) => p.isNumberLiteral() && Number.isInteger(p.value))) return true;
		const whole = (x: ts.Expression) => this.whole(x, depth + 1);
		if (ts.isPrefixUnaryExpression(e)) return e.operator === K.TildeToken || ((e.operator === K.MinusToken || e.operator === K.PlusToken || e.operator === K.PlusPlusToken || e.operator === K.MinusMinusToken) && whole(e.operand));
		if (ts.isPostfixUnaryExpression(e)) return whole(e.operand);
		if (ts.isBinaryExpression(e)) {
			switch (e.operatorToken.kind) {
				case K.BarToken:
				case K.AmpersandToken:
				case K.CaretToken:
				case K.LessThanLessThanToken:
				case K.GreaterThanGreaterThanToken:
				case K.GreaterThanGreaterThanGreaterThanToken:
					return true;
				case K.PlusToken:
				case K.MinusToken:
				case K.AsteriskToken:
				case K.PercentToken:
					return whole(e.left) && whole(e.right);
				case K.CommaToken:
				case K.EqualsToken:
					return whole(e.right);
			}
			return false;
		}
		if (ts.isConditionalExpression(e)) return whole(e.whenTrue) && whole(e.whenFalse);
		if (ts.isCallExpression(e)) {
			const callee = ts.skipParentheses(e.expression);
			if (ts.isPropertyAccessExpression(callee) && ts.isIdentifier(callee.expression) && callee.expression.text === 'Math' && this.lib(callee.expression)) {
				const fn = callee.name.text;
				return WHOLE_MATH.has(fn) || (WHOLE_OF_WHOLE_MATH.has(fn) && e.arguments.length > 0 && e.arguments.every(whole));
			}
			if (ts.isPropertyAccessExpression(callee) && WHOLE_MEMBERS.has(callee.name.text) && this.lib(callee.name)) return true;
			const fn = this.symbol(callee);
			const d = fn ? this.functionOf(fn) : undefined;
			if (d) return this.returnsWhole(fn!, d);
			return this.javaWhole(e) ?? false;
		}
		if (ts.isPropertyAccessExpression(e)) {
			if (WHOLE_MEMBERS.has(e.name.text) && this.lib(e.name)) return true;
			const sym = this.symbol(e.name);
			if (sym && this.symbolWhole(sym)) return true;
			return this.javaWhole(e) ?? false;
		}
		if (ts.isIdentifier(e)) {
			const sym = this.symbol(e);
			return !!sym && this.symbolWhole(sym);
		}
		return false;
	}

	private lib(n: ts.Node): boolean {
		const decls = this.checker.getSymbolAtLocation(n)?.declarations ?? [];
		return decls.length > 0 && decls.every(isLibDeclaration);
	}

	private symbol(n: ts.Node): ts.Symbol | undefined {
		const s = this.checker.getSymbolAtLocation(n);
		return s && s.flags & ts.SymbolFlags.Alias ? this.checker.getAliasedSymbol(s) : s;
	}

	/** Every value a variable, parameter, field or getter of the program's code has is whole; a cycle is assumed whole until a value says otherwise. */
	private symbolWhole(sym: ts.Symbol): boolean {
		const cached = this.known.get(sym);
		if (cached !== undefined) return cached;
		if (this.active.has(sym)) return true;
		const d = sym.valueDeclaration ?? sym.declarations?.[0];
		if (!d || d.getSourceFile().isDeclarationFile || !this.own.has(d.getSourceFile())) return false;
		this.active.add(sym);
		let result: boolean;
		try {
			result = this.valuesWhole(sym, d);
		} finally {
			this.active.delete(sym);
		}
		if (!this.active.size || !result) this.known.set(sym, result);
		return result;
	}

	private valuesWhole(sym: ts.Symbol, d: ts.Declaration): boolean {
		if (ts.isGetAccessorDeclaration(d)) return this.bodyReturnsWhole(d);
		const eligible = ts.isVariableDeclaration(d) ? ts.isIdentifier(d.name) && !ts.isForInStatement(d.parent.parent) && !ts.isForOfStatement(d.parent.parent) : ts.isParameter(d) ? this.callersKnown(d.parent) && ts.isIdentifier(d.name) && !d.dotDotDotToken : ts.isPropertyDeclaration(d) ? this.closed(d) : false;
		if (!eligible) return false;
		const writes = this.index().get(sym) ?? [];
		if (ts.isParameter(d) && !writes.length) return false;
		const given = writes.filter((w) => w !== 'kept');
		return given.length > 0 && given.every((w) => w !== 'unknown' && this.whole(w, 1));
	}

	/** A field only the class sets: private, protected or readonly. */
	private closed(d: ts.PropertyDeclaration): boolean {
		const flags = ts.getCombinedModifierFlags(d);
		return ts.isPrivateIdentifier(d.name) || !!(flags & (ts.ModifierFlags.Private | ts.ModifierFlags.Protected | ts.ModifierFlags.Readonly));
	}

	/** A function every call of which the program makes: a module's own function or a class's private method. */
	private callersKnown(fn: ts.Node): boolean {
		if (ts.isMethodDeclaration(fn)) return ts.isPrivateIdentifier(fn.name) || !!(ts.getCombinedModifierFlags(fn) & ts.ModifierFlags.Private);
		const decl = ts.isFunctionDeclaration(fn) ? fn : (ts.isArrowFunction(fn) || ts.isFunctionExpression(fn)) && ts.isVariableDeclaration(fn.parent) && fn.parent.initializer === fn ? fn.parent : undefined;
		if (!decl) return false;
		const stmt = ts.isVariableDeclaration(decl) ? decl.parent.parent : decl;
		return !(ts.canHaveModifiers(stmt) && ts.getModifiers(stmt)?.some((m) => m.kind === K.ExportKeyword || m.kind === K.DefaultKeyword));
	}

	/** The function a callee names: a function declaration, a function a const holds, a method or a getter. */
	private functionOf(sym: ts.Symbol): ts.FunctionLikeDeclaration | undefined {
		const d = sym.valueDeclaration;
		if (!d || d.getSourceFile().isDeclarationFile || !this.own.has(d.getSourceFile())) return undefined;
		if (ts.isFunctionDeclaration(d) || ts.isMethodDeclaration(d)) return d.body ? d : undefined;
		if (ts.isVariableDeclaration(d) && d.parent.flags & ts.NodeFlags.Const && d.initializer && (ts.isArrowFunction(d.initializer) || ts.isFunctionExpression(d.initializer))) return d.initializer;
		return undefined;
	}

	private returnsWhole(sym: ts.Symbol, fn: ts.FunctionLikeDeclaration): boolean {
		// A method a subclass may override returns what the override does.
		if (ts.isMethodDeclaration(fn) && !this.callersKnown(fn)) return false;
		const cached = this.known.get(sym);
		if (cached !== undefined) return cached;
		if (this.active.has(sym)) return true;
		this.active.add(sym);
		let result: boolean;
		try {
			result = this.bodyReturnsWhole(fn);
		} finally {
			this.active.delete(sym);
		}
		if (!this.active.size || !result) this.known.set(sym, result);
		return result;
	}

	private bodyReturnsWhole(fn: ts.FunctionLikeDeclaration): boolean {
		if (!fn.body) return false;
		if (!ts.isBlock(fn.body)) return this.whole(fn.body, 1);
		const returns: (ts.Expression | undefined)[] = [];
		const visit = (n: ts.Node): void => {
			if (ts.isReturnStatement(n)) returns.push(n.expression);
			else if (ts.isFunctionLike(n) || ts.isClassLike(n)) return;
			ts.forEachChild(n, visit);
		};
		ts.forEachChild(fn.body, visit);
		return returns.length > 0 && returns.every((r) => !!r && this.whole(r, 1));
	}

	/** Every value each name of the program's code is given, gathered once. */
	private index(): Map<ts.Symbol, Write[]> {
		if (this.writes) return this.writes;
		const writes = new Map<ts.Symbol, Write[]>();
		const add = (sym: ts.Symbol | undefined, w: Write) => {
			if (!sym) return;
			const list = writes.get(sym);
			if (list) list.push(w);
			else writes.set(sym, [w]);
		};
		const target = (n: ts.Expression) => (ts.isIdentifier(n) ? this.symbol(n) : ts.isPropertyAccessExpression(n) ? this.symbol(n.name) : undefined);
		const unknownTargets = (n: ts.Node): void => {
			if (ts.isIdentifier(n)) add(this.symbol(n), 'unknown');
			else if (ts.isPropertyAccessExpression(n)) add(this.symbol(n.name), 'unknown');
			else ts.forEachChild(n, unknownTargets);
		};
		const visit = (n: ts.Node): void => {
			if (ts.isVariableDeclaration(n) && ts.isIdentifier(n.name) && n.initializer) add(this.symbol(n.name), n.initializer);
			else if (ts.isVariableDeclaration(n) && !ts.isIdentifier(n.name)) unknownTargets(n.name);
			else if (ts.isPropertyDeclaration(n) && n.initializer) add(this.symbol(n.name), n.initializer);
			else if (ts.isParameter(n) && n.initializer) add(this.symbol(n.name), n.initializer);
			else if (ts.isBinaryExpression(n) && n.operatorToken.kind >= K.FirstAssignment && n.operatorToken.kind <= K.LastAssignment) {
				const left = ts.skipParentheses(n.left);
				if (ts.isObjectLiteralExpression(left) || ts.isArrayLiteralExpression(left)) unknownTargets(left);
				else add(target(left), WHOLE_ASSIGNMENTS.has(n.operatorToken.kind) ? n.right : 'unknown');
			} else if ((ts.isPrefixUnaryExpression(n) || ts.isPostfixUnaryExpression(n)) && (n.operator === K.PlusPlusToken || n.operator === K.MinusMinusToken)) add(target(ts.skipParentheses(n.operand)), 'kept');
			else if ((ts.isForInStatement(n) || ts.isForOfStatement(n)) && !ts.isVariableDeclarationList(n.initializer)) unknownTargets(n.initializer);
			else if (ts.isCallExpression(n) || ts.isNewExpression(n)) {
				const callee = ts.skipParentheses(n.expression);
				const sig = signature(this.symbol(ts.isPropertyAccessExpression(callee) ? callee.name : callee));
				if (sig) {
					const args = n.arguments ?? ts.factory.createNodeArray();
					const spread = args.findIndex(ts.isSpreadElement);
					sig.parameters.forEach((p, k) => {
						const s = this.symbol(p.name);
						if (spread >= 0 && k >= spread) add(s, 'unknown');
						else if (k < args.length) add(s, args[k]);
						else if (!p.initializer) add(s, 'unknown');
					});
				}
			}
			// A function used as a value (a callback, `fn.call(…)`): called where the program cannot see.
			if (ts.isIdentifier(n) && !called(n)) {
				const sig = signature(this.symbol(n));
				if (sig) for (const p of sig.parameters) add(this.symbol(p.name), 'unknown');
			}
			ts.forEachChild(n, visit);
		};
		const signature = (sym: ts.Symbol | undefined): ts.SignatureDeclaration | undefined => {
			const fn = sym && (sym.valueDeclaration ?? sym.declarations?.[0]);
			if (!fn) return undefined;
			if (ts.isFunctionDeclaration(fn) || ts.isMethodDeclaration(fn)) return fn;
			return ts.isVariableDeclaration(fn) && fn.initializer && (ts.isArrowFunction(fn.initializer) || ts.isFunctionExpression(fn.initializer)) ? fn.initializer : undefined;
		};
		const called = (n: ts.Identifier): boolean => {
			const callee = ts.isPropertyAccessExpression(n.parent) && n.parent.name === n ? n.parent : n;
			let p: ts.Node = callee.parent;
			let at: ts.Node = callee;
			while (ts.isParenthesizedExpression(p)) [at, p] = [p, p.parent];
			return ((ts.isCallExpression(p) || ts.isNewExpression(p)) && p.expression === at) || ts.isFunctionDeclaration(n.parent) || ts.isMethodDeclaration(n.parent) || ts.isVariableDeclaration(n.parent);
		};
		for (const f of this.files) visit(f);
		this.writes = writes;
		return writes;
	}
}
