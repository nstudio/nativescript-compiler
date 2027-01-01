// Ordinary strict-TS patterns: generic reactive state store + generic binary-heap priority queue.

// 1. Generic state store with Partial/functional setState, subscribe/unsubscribe, and null fields
type Listener<S> = (next: S, prev: S) => void;

interface Store<S> {
	getState(): S;
	setState(updater: Partial<S> | ((prev: S) => S)): void;
	subscribe(listener: Listener<S>): () => void;
	select<R>(selector: (state: S) => R): R;
}

function createStore<S extends object>(initial: S): Store<S> {
	let state: S = { ...initial };
	const listeners = new Set<Listener<S>>();
	return {
		getState() {
			return state;
		},
		setState(updater) {
			const prev = state;
			const next: S = typeof updater === 'function' ? (updater as (p: S) => S)(prev) : { ...prev, ...updater };
			if (Object.is(prev, next)) return;
			state = next;
			for (const fn of [...listeners]) {
				fn(state, prev);
			}
		},
		subscribe(listener) {
			listeners.add(listener);
			return () => {
				listeners.delete(listener);
			};
		},
		select<R>(selector: (s: S) => R): R {
			return selector(state);
		},
	};
}

interface AppState {
	count: number;
	user: string | null;
	error: string | null;
	tags: string[];
}

const store = createStore<AppState>({ count: 0, user: null, error: null, tags: ['init'] });
const log: string[] = [];
const unsub = store.subscribe((next, prev) => {
	log.push(`${prev.count}->${next.count}:${next.user}:${next.error}`);
});

store.setState({ count: 1, user: 'ada' });
store.setState((s) => ({ ...s, count: s.count + 2, error: 'timeout' }));
store.setState({ error: null });
unsub();
store.setState({ count: 99 });

console.log('store-state:', JSON.stringify(store.getState()));
console.log('store-select:', store.select((s) => `${s.user}#${s.count}#${s.tags.join('+')}`));
console.log('store-log:', log.join(' | '));

// 2. Generic binary-heap PriorityQueue<T>
class PriorityQueue<T> {
	private heap: T[] = [];
	private readonly compare: (a: T, b: T) => number;

	constructor(compare: (a: T, b: T) => number) {
		this.compare = compare;
	}

	get size(): number {
		return this.heap.length;
	}

	peek(): T | undefined {
		return this.heap[0];
	}

	push(item: T): void {
		this.heap.push(item);
		this.siftUp(this.heap.length - 1);
	}

	pop(): T | undefined {
		const n = this.heap.length;
		if (n === 0) return undefined;
		const top = this.heap[0];
		const last = this.heap.pop()!;
		if (n > 1) {
			this.heap[0] = last;
			this.siftDown(0);
		}
		return top;
	}

	private siftUp(i: number): void {
		while (i > 0) {
			const parent = (i - 1) >> 1;
			if (this.compare(this.heap[i], this.heap[parent]) < 0) {
				const tmp = this.heap[i];
				this.heap[i] = this.heap[parent];
				this.heap[parent] = tmp;
				i = parent;
			} else {
				break;
			}
		}
	}

	private siftDown(i: number): void {
		const n = this.heap.length;
		while (true) {
			let smallest = i;
			const left = 2 * i + 1;
			const right = 2 * i + 2;
			if (left < n && this.compare(this.heap[left], this.heap[smallest]) < 0) smallest = left;
			if (right < n && this.compare(this.heap[right], this.heap[smallest]) < 0) smallest = right;
			if (smallest === i) break;
			[this.heap[i], this.heap[smallest]] = [this.heap[smallest], this.heap[i]];
			i = smallest;
		}
	}
}

const numPQ = new PriorityQueue<number>((a, b) => a - b);
for (const v of [5, 1, 8, 3, 2, 7, 1]) numPQ.push(v);
const poppedNums: number[] = [];
while (numPQ.size > 0) poppedNums.push(numPQ.pop()!);
console.log('pq-nums:', poppedNums.join(','), 'empty:', numPQ.peek(), numPQ.pop());

interface Job {
	id: string;
	priority: number;
}
const jobPQ = new PriorityQueue<Job>((a, b) => a.priority - b.priority);
jobPQ.push({ id: 'low', priority: 10 });
jobPQ.push({ id: 'urgent', priority: 1 });
jobPQ.push({ id: 'mid', priority: 5 });
const jobs: string[] = [];
while (jobPQ.size > 0) {
	const j = jobPQ.pop();
	if (j) jobs.push(`${j.id}:${j.priority}`);
}
console.log('pq-jobs:', jobs.join(','));
