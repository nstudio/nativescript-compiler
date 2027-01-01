import type ts from 'typescript';
import type { Mark, Value } from './conversion.ts';

/**
 * Substitution map (`node -> emitted code`) that structurally tracks which entries were actually read during a scope,
 * so callers never grep or regex emitted code strings to verify whether a substitution was consumed.
 */
export class TrackedSubst extends Map<ts.Node, string> {
	private readonly trackers: Set<ts.Node>[] = [];

	override get(key: ts.Node): string | undefined {
		const val = super.get(key);
		if (val !== undefined) {
			for (const t of this.trackers) t.add(key);
		}
		return val;
	}

	/** Runs `fn` and returns its result alongside the set of substituted AST nodes read during `fn`. */
	trackReads<T>(fn: () => T): { result: T; read: Set<ts.Node> } {
		const read = new Set<ts.Node>();
		this.trackers.push(read);
		try {
			return { result: fn(), read };
		} finally {
			this.trackers.pop();
		}
	}
}

/**
 * Structured emitted expression carrying code alongside its semantic metadata (purity, throwing, outermost mark),
 * replacing ad-hoc string-keyed lookups over raw emitted source text as producers migrate.
 */
export interface EmittedExpr {
	readonly code: string;
	readonly throws: boolean;
	readonly pure: boolean;
	readonly nullable?: boolean;
	readonly mark?: Mark;
}

/** Constructs a structured `EmittedExpr`. */
export function emitted(code: string, opts?: { throws?: boolean; pure?: boolean; nullable?: boolean; mark?: Mark }): EmittedExpr {
	return { code, throws: opts?.throws ?? false, pure: opts?.pure ?? false, ...(opts?.nullable ? { nullable: true } : {}), ...(opts?.mark ? { mark: opts.mark } : {}) };
}

/** Constructs a pure `EmittedExpr` (evaluating twice equals evaluating once). */
export function pureExpr(code: string, mark?: Mark): EmittedExpr {
	return mark ? { code, throws: false, pure: true, mark } : { code, throws: false, pure: true };
}

/** Constructs a marked `EmittedExpr`. */
export function markedExpr(code: string, mark: Mark, opts?: { throws?: boolean; pure?: boolean }): EmittedExpr {
	return { code, throws: opts?.throws ?? false, pure: opts?.pure ?? false, mark };
}

/** Extracts raw code text from either a string or an `EmittedExpr`. */
export function exprText(expr: string | EmittedExpr): string {
	return typeof expr === 'string' ? expr : expr.code;
}

/**
 * What one translation's producers recorded of the code they emitted (its outermost operation, and whether reading it twice
 * is reading it once), kept by the code: a string carries no fields, and readers get code from `expr`, the conversions and
 * built strings alike. Producers that emit one string share its entry, so an entry must describe the text's outermost
 * operation, never where the text came from. Each translator owns one (`marks`), so nothing one translation records
 * reaches another.
 */
export class CodeMarks {
	protected readonly made = new Map<string, Value>();
	private readonly pureCodes = new Set<string>();
	private readonly nullableCodes = new Set<string>();

	/** Registers a structured `EmittedExpr` and returns its code string for incremental callers. */
	emit(expr: EmittedExpr): string {
		if (expr.pure) this.pureCodes.add(expr.code);
		if (expr.nullable) this.nullableCodes.add(expr.code);
		if (expr.mark || expr.throws || expr.nullable) {
			this.made.set(expr.code, {
				code: expr.code,
				throws: expr.throws,
				pure: expr.pure || this.pureCodes.has(expr.code),
				...(expr.nullable || this.nullableCodes.has(expr.code) ? { nullable: true } : {}),
				...(expr.mark ? { mark: expr.mark } : {}),
			});
		}
		return expr.code;
	}

	/** Reads a structured `EmittedExpr` view of previously emitted code. */
	read(code: string | EmittedExpr): EmittedExpr {
		if (typeof code !== 'string') return code;
		return this.valueOf(code);
	}

	/** Code, recorded with its outermost operation. */
	marked(code: string, mark: Mark): string {
		const prev = this.made.get(code);
		this.made.set(code, { code, throws: prev?.throws ?? false, pure: this.pureCodes.has(code), ...(this.nullableCodes.has(code) ? { nullable: true } : {}), mark });
		return code;
	}

	valueOf(code: string): Value {
		return this.made.get(code) ?? { code, throws: false, pure: this.pureCodes.has(code), ...(this.nullableCodes.has(code) ? { nullable: true } : {}) };
	}

	markOf(code: string): Mark | undefined {
		return this.made.get(code)?.mark;
	}

	/** Whether `code`'s recorded outermost operation is `op`. */
	isOp(code: string, op: Mark['op']): boolean {
		return this.made.get(code)?.mark?.op === op;
	}

	/** Whether `code` was produced by the named runtime helper (unwrapping an outer `try` if any). */
	isHelper(code: string, name: Extract<Mark, { op: 'helper' }>['name']): boolean {
		const m = this.markOf(code);
		const inner = m?.op === 'try' ? m.of.mark : m;
		return inner?.op === 'helper' && inner.name === name;
	}

	/** `(${code})`, preserving purity, nullability, and parenthesization-invariant marks (`helper`, `promiseStatic`, `cell`, `empty`, `nullishOptional`, `cast`, `implicit`). */
	parens(code: string): string {
		const wrapped = `(${code})`;
		if (this.pureCodes.has(code)) this.pureCodes.add(wrapped);
		if (this.nullableCodes.has(code)) this.nullableCodes.add(wrapped);
		const prev = this.made.get(code);
		if (prev?.mark && ['helper', 'promiseStatic', 'cell', 'empty', 'nullishOptional', 'cast', 'implicit'].includes(prev.mark.op)) {
			this.made.set(wrapped, { ...prev, code: wrapped });
		}
		return wrapped;
	}

	/** Records a `jsGet(...)` dynamic member read so callers test structurally instead of prefix-matching. */
	jsGetCode(code: string): string {
		return this.marked(code, { op: 'helper', name: 'jsGet', of: this.valueOf(code), rest: '' });
	}

	/** Records `base.optional` (or `base?.optional`) for a `JSNullish<T>` read and marks it nullable. */
	nullishOptional(base: string, safe = false): string {
		const code = `${base}${safe ? '?' : ''}.optional`;
		this.nullableCode(this.marked(code, { op: 'nullishOptional', of: this.valueOf(base), ...(safe ? { safe: true } : {}) }));
		return code;
	}

	/** Returns the base expression of a recorded `x.optional` nullish read, if non-safe. */
	nullishOptionalBase(code: string): string | null {
		const m = this.markOf(code);
		return m?.op === 'nullishOptional' && !m.safe ? m.of.code : null;
	}

	/** Records a Kotlin callable reference (`::f` / `r::m`); `unqualified` holds `f` for top-level `::f`. */
	fnRef(code: string, unqualified?: string): string {
		return this.marked(code, unqualified !== undefined ? { op: 'fnRef', unqualified } : { op: 'fnRef' });
	}

	/** Whether `code` was recorded as a Kotlin callable reference (`::f` / `r::m`). */
	isFnRef(code: string): boolean {
		return this.markOf(code)?.op === 'fnRef';
	}

	/** Returns the bare name `f` if `code` was recorded as an unqualified callable reference `::f`, else null. */
	unqualifiedFnRef(code: string): string | null {
		const m = this.markOf(code);
		return m?.op === 'fnRef' && m.unqualified !== undefined ? m.unqualified : null;
	}

	/** Parenthesizes a recorded Kotlin callable reference when placed before `(` or `.let`. */
	callable(code: string): string {
		return this.isFnRef(code) ? `(${code})` : code;
	}

	/** Records a class reference (`X::class.java` or `X.self`) with its underlying receiver name. */
	classRef(receiver: string, suffix: '::class.java' | '.self'): string {
		return this.marked(`${receiver}${suffix}`, { op: 'classRef', receiver });
	}

	/** Returns the receiver of a recorded class reference, or null. */
	classRefOf(code: string): string | null {
		const m = this.markOf(code);
		return m?.op === 'classRef' ? m.receiver : null;
	}

	/** Records a `JSPromise.(resolve|reject|race|any|allAny)(...)` static call. */
	promiseStaticCode(code: string, inner: string, method: Extract<Mark, { op: 'promiseStatic' }>['method']): string {
		return this.marked(code, { op: 'promiseStatic', inner, method });
	}

	/** Returns the structured `promiseStatic` mark of `code` (unwrapping `try`), if any. */
	promiseStaticOf(code: string): Extract<Mark, { op: 'promiseStatic' }> | null {
		let m = this.markOf(code);
		if (m?.op === 'try') m = m.of.mark;
		return m?.op === 'promiseStatic' ? m : null;
	}

	/** Records a direct native construction (`JSArray<T>(...)`, `JSSet<T>(...)`, `MyType(...)`). */
	constructed(code: string, type: string): string {
		return this.marked(code, { op: 'constructed', type });
	}

	/** Whether `code` was recorded as a direct construction of `type`. */
	isConstructed(code: string, type: string): boolean {
		const m = this.markOf(code);
		const inner = m?.op === 'try' ? m.of.mark : m;
		return inner?.op === 'constructed' && inner.type === type;
	}

	/** Records a Kotlin/Swift `target = value` statement assignment (which does not yield a value in Kotlin). */
	statementAssign(code: string, target: string, value: string, targetThrows = false): string {
		return this.marked(code, { op: 'assign', target, value: this.valueOf(value), targetThrows });
	}

	/** Whether `code` was recorded as a non-optional cast (`(x as T)` or `(x as! T)`). */
	isNonOptionalCast(code: string): boolean {
		const m = this.markOf(code);
		return m?.op === 'cast' && !m.optional && !m.implicit && !m.up;
	}

	/** Whether `code` was recorded as an optional cast (`(x as T?)` or `(x as? T)`). */
	isOptionalCast(code: string): boolean {
		const m = this.markOf(code);
		return m?.op === 'cast' && m.optional;
	}

	/** Code that may evaluate to null/nil natively (e.g., `jsUnlessNullish`, `?.let`, `jsCodePointAt`). */
	nullableCode(code: string): string {
		this.nullableCodes.add(code);
		const v = this.made.get(code);
		if (v) v.nullable = true;
		return code;
	}

	/** Whether `code` was recorded as natively nullable. */
	isNullableCode(code: string): boolean {
		return this.nullableCodes.has(code);
	}

	/** Code that gives the same value however often it is read: a name, a path of names, a literal, a translator temporary. */
	pureCode(code: string): string {
		this.pureCodes.add(code);
		const v = this.made.get(code);
		if (v) v.pure = true;
		return code;
	}

	/** Whether reading code twice is reading it once (else it is bound first). */
	isPure(code: string): boolean {
		return this.pureCodes.has(code);
	}

	/** A name, or a chain of member reads from one (`Module_x.items`, `this.page`): evaluating it twice is evaluating it once. */
	isPath(code: string): boolean {
		const c = this.markOf(code);
		return this.isPure(code) || (c?.op === 'member' && !c.optional && !c.dynamic && this.isPath(c.of.code));
	}
}
