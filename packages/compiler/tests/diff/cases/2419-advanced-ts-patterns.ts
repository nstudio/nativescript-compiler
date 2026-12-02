// Advanced TypeScript lowering parity checks across Swift and Kotlin:
// 1. Compound assignment on nullable numbers preserves RHS grouping (`n -= a + b`, `n -= a - b`).
// 2. Widening `T[]` to `(T | null)[]` preserves shared array identity AND allows storing `null`.
// 3. Constructor-initialized noted function field (`fn: (() => boolean) | null = null`) checks `!== null`.
// 4. Iterable object literal (`{ [Symbol.iterator]() { ... } }`) and `JSArray` passed as `Iterable<T>`.
// 5. `new Map(map.entries())` with optional values & `Promise.then` with defaulted multi-param function.
// 6. Protocol method returning `string | null` (nullish) read through `<Protocol>Object`.
// 7. Generic `Comparator<T>` function alias preserved alongside unresolved generic alias erasure.

// 1. Compound assignment RHS grouping on nullable numbers
function adjustOffsets(lineNumber?: number, column?: number): string {
	let l = lineNumber ?? 10;
	let c = column ?? 20;
	function step(ln: number | undefined, col: number | undefined): string {
		if (ln !== undefined && col !== undefined) {
			ln -= 2 + 3; // must be ln - (2 + 3) = 5, NOT (ln - 2) + 3 = 11
			col -= 8 - 3; // must be col - (8 - 3) = 15, NOT (col - 8) - 3 = 9
		}
		return `${ln},${col}`;
	}
	return step(l, c);
}
console.log('compound', adjustOffsets(10, 20));

// 2. Array<T> widened to Array<T | null> (both out-param identity and writing null)
class Box {
	constructor(public v: number) {}
}
function fillFirst(out: Array<Box | null>): void {
	out[0] = new Box(42);
}
const boxes: Box[] = [];
fillFirst(boxes);
console.log('alias-identity', boxes.length, boxes[0].v);

const cache: Box[] = [new Box(1), new Box(2), new Box(3)];
const tmp: Array<Box | null> = cache;
tmp[1] = null;
const kept = tmp.filter((x): x is Box => x !== null);
console.log('alias-null-write', kept.map((b) => b.v).join(','));

// 3. Constructor-initialized noted function field compared strictly with null
type Pred = (a: number) => boolean;
class Runner {
	private readonly pred: Pred | null;
	constructor(pred: Pred | null = null) {
		this.pred = pred;
	}
	check(x: number): boolean {
		if (this.pred !== null && !this.pred(x)) {
			return false;
		}
		return true;
	}
}
console.log('pred-null', new Runner().check(5));
console.log('pred-fn', new Runner((x) => x > 10).check(5), new Runner((x) => x > 10).check(15));

// 4. Iterable object literal + JSArray as Iterable<never>
const emptyIter: Iterable<never> = Object.freeze([]);
function makeRange(n: number): Iterable<number> {
	return {
		[Symbol.iterator](): Iterator<number> {
			let i = 0;
			return {
				next(): IteratorResult<number> {
					if (i < n) return { done: false, value: i++ };
					return { done: true, value: undefined };
				},
			};
		},
	};
}
const collected: number[] = [];
for (const x of makeRange(4)) collected.push(x);
for (const _ of emptyIter) collected.push(-1);
console.log('iterables', collected.join(','));

// 5. Protocol method returning `string | null` read via wrapper
interface ISnap {
	read(): string | null;
}
class MemSnap implements ISnap {
	private i = 0;
	constructor(private readonly chunks: string[]) {}
	read(): string | null {
		return this.i < this.chunks.length ? this.chunks[this.i++] : null;
	}
}
function drainSnap(raw: unknown): string {
	const snap = raw as ISnap;
	let out = '';
	let chunk: string | null;
	while ((chunk = snap.read()) !== null) out += chunk;
	return out;
}
console.log('snap', drainSnap(new MemSnap(['hello', '-', 'world'])));

// 6. Generic function alias Comparator<T> + conditional alias erasure
type Comparator<T> = (a: T, b: T) => number;
function reverseCmp<TItem>(cmp: Comparator<TItem>): Comparator<TItem> {
	return (a, b) => -cmp(a, b);
}
const desc = reverseCmp<number>((a, b) => a - b);
console.log('cmp', [3, 1, 2].sort(desc).join(','));

// 7. Narrowed `string | Box` receiver for `.charCodeAt` and `.length`
function firstAndLastCode(val: string | Box): string {
	if (typeof val === 'string') {
		return `${val.charCodeAt(0)},${val.charCodeAt(val.length - 1)}`;
	}
	return `box:${val.v}`;
}
console.log('narrowed', firstAndLastCode('AZ'), firstAndLastCode(new Box(7)));
