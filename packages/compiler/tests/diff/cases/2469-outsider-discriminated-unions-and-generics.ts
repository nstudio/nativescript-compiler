// Outsider TypeScript torture test 3: discriminated unions, recursive AST evaluator, Result<T, E>, generic collections.
type Result<T, E = string> = { ok: true; value: T } | { ok: false; error: E };

function ok<T>(value: T): Result<T, never> {
	return { ok: true, value };
}
function err<E>(error: E): Result<never, E> {
	return { ok: false, error };
}
function mapResult<T, U, E>(r: Result<T, E>, fn: (v: T) => U): Result<U, E> {
	return r.ok ? { ok: true, value: fn(r.value) } : r;
}
function flatMapResult<T, U, E>(r: Result<T, E>, fn: (v: T) => Result<U, E>): Result<U, E> {
	return r.ok ? fn(r.value) : r;
}

const r1: Result<number> = ok(21);
const r2 = flatMapResult(mapResult(r1, (x) => x * 2), (x) => (x > 40 ? ok(`big:${x}`) : err('small')));
const r3 = flatMapResult<number, string, string>(err('boom'), (x) => ok(`${x}`));
console.log('results', JSON.stringify(r2), JSON.stringify(r3));

type Expr =
	| { kind: 'lit'; value: number }
	| { kind: 'var'; name: string }
	| { kind: 'neg'; inner: Expr }
	| { kind: 'bin'; op: '+' | '-' | '*'; left: Expr; right: Expr };

function evalExpr(e: Expr, env: Map<string, number>): number {
	switch (e.kind) {
		case 'lit':
			return e.value;
		case 'var': {
			const v = env.get(e.name);
			if (v === undefined) throw new Error(`missing ${e.name}`);
			return v;
		}
		case 'neg':
			return -evalExpr(e.inner, env);
		case 'bin': {
			const l = evalExpr(e.left, env);
			const r = evalExpr(e.right, env);
			if (e.op === '+') return l + r;
			if (e.op === '-') return l - r;
			return l * r;
		}
	}
}

const ast: Expr = {
	kind: 'bin',
	op: '*',
	left: { kind: 'bin', op: '+', left: { kind: 'var', name: 'x' }, right: { kind: 'lit', value: 3 } },
	right: { kind: 'neg', inner: { kind: 'lit', value: 4 } },
};
console.log('ast', evalExpr(ast, new Map([['x', 5]])));

function groupBy<T, K>(items: readonly T[], keyFn: (item: T) => K): Map<K, T[]> {
	const out = new Map<K, T[]>();
	for (const item of items) {
		const k = keyFn(item);
		let bucket = out.get(k);
		if (!bucket) {
			bucket = [];
			out.set(k, bucket);
		}
		bucket.push(item);
	}
	return out;
}

function partition<T>(items: readonly T[], pred: (item: T) => boolean): [T[], T[]] {
	const yes: T[] = [];
	const no: T[] = [];
	for (const item of items) (pred(item) ? yes : no).push(item);
	return [yes, no];
}

const grouped = groupBy(['ant', 'ape', 'bear', 'bat', 'cat'], (s) => s[0]);
console.log('grouped', JSON.stringify([...grouped.entries()]));
const [evens, odds] = partition([1, 2, 3, 4, 5, 6], (n) => n % 2 === 0);
console.log('partition', JSON.stringify(evens), JSON.stringify(odds));
