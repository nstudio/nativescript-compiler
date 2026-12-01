// Generic type parameter narrowing (T & {}, T & RegExp), recursive untyped generic return (deepClone),
// NoInfer<T>, type-predicate generic erasure (isArrayOf), unbound generic null compare, and <T> cast on <T extends number>.
function deepClone<T>(obj: T): T {
	if (!obj || typeof obj !== 'object') {
		return obj;
	}
	if (obj instanceof RegExp) {
		return obj;
	}
	const result: any = Array.isArray(obj) ? [] : {};
	Object.entries(obj).forEach(([key, value]) => {
		result[key] = value && typeof value === 'object' ? deepClone(value) : value;
	});
	return result;
}

function assertDefined<T>(value: T): void {
	if (value === null || value === undefined) {
		throw new Error('not defined');
	}
}

function typeCheck<T = never>(_thing: NoInfer<T>): void {}

function isString(v: unknown): v is string {
	return typeof v === 'string';
}

function isArrayOf<T>(value: unknown, check: (item: unknown) => item is T): value is T[] {
	return Array.isArray(value) && value.every(check);
}

class Classifier<T extends number> {
	private table = new Uint8Array(16);
	private def: number;
	constructor(def: T) {
		this.def = def;
		this.table.fill(def);
	}
	set(code: number, v: T): void {
		this.table[code] = v;
	}
	get(code: number): T {
		return code < 16 ? <T>this.table[code] : <T>this.def;
	}
}

const orig = { a: 1, b: { c: 2 } };
const cloned = deepClone(orig);
cloned.b.c = 99;
const re = /abc/i;
const clonedRe = deepClone(re);
console.log(orig.b.c, cloned.b.c, deepClone(42), clonedRe.source, clonedRe.ignoreCase);
assertDefined(1);
let threw = false;
try {
	assertDefined(null);
} catch {
	threw = true;
}
typeCheck<number>(123);
console.log(threw, isArrayOf(['a', 'b'], isString), isArrayOf(['a', 1], isString));
const cls = new Classifier<number>(7);
cls.set(3, 9);
console.log(cls.get(3), cls.get(4), cls.get(20));
