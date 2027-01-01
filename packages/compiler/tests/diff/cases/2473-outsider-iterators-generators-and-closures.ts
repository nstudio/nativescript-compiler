// Outsider TypeScript torture test 7: generators, custom iterables, Symbol.iterator, Map/Set spreading, tuple rest, currying.
function* range(start: number, end: number, step = 1): Generator<number> {
	for (let i = start; i < end; i += step) yield i;
}
function* take<T>(it: Iterable<T>, n: number): Generator<T> {
	let count = 0;
	for (const x of it) {
		if (count++ >= n) return;
		yield x;
	}
}
console.log('genRange', JSON.stringify([...take(range(10, 100, 7), 5)]));

class RingBuffer<T> {
	private data: T[] = [];
	private cap: number;
	constructor(cap: number) {
		this.cap = cap;
	}
	push(item: T): void {
		if (this.data.length >= this.cap) this.data.shift();
		this.data.push(item);
	}
	[Symbol.iterator](): Iterator<T> {
		let idx = 0;
		const items = this.data;
		return {
			next(): IteratorResult<T> {
				return idx < items.length ? { value: items[idx++], done: false } : { value: undefined as unknown as T, done: true };
			},
		};
	}
}

const rb = new RingBuffer<string>(3);
for (const s of ['a', 'b', 'c', 'd', 'e']) rb.push(s);
console.log('ring', JSON.stringify([...rb]));

const curryAdd = (a: number) => (b: number) => (c: number) => a + b + c;
console.log('curry', curryAdd(1)(20)(300));

function memoize<A extends string | number, R>(fn: (arg: A) => R): (arg: A) => R {
	const cache = new Map<A, R>();
	return (arg: A): R => {
		if (cache.has(arg)) return cache.get(arg)!;
		const res = fn(arg);
		cache.set(arg, res);
		return res;
	};
}
let fibCalls = 0;
const fib = memoize((n: number): number => {
	fibCalls++;
	return n <= 1 ? n : fib(n - 1) + fib(n - 2);
});
console.log('memoFib', fib(10), fibCalls);
