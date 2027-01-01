// Ordinary strict-TS patterns: generic deepClone (with Date, RegExp, Array, Map, Set, cycles) and structural object diff.

// 1. Generic deepClone
function deepClone<T>(value: T, seen = new WeakMap<object, unknown>()): T {
	if (value === null || typeof value !== 'object') return value;
	const obj = value as unknown as object;
	if (seen.has(obj)) return seen.get(obj) as T;

	if (value instanceof Date) return new Date(value.getTime()) as unknown as T;
	if (value instanceof RegExp) return new RegExp(value.source, value.flags) as unknown as T;

	if (Array.isArray(value)) {
		const out: unknown[] = [];
		seen.set(obj, out);
		for (let i = 0; i < value.length; i++) {
			out.push(deepClone(value[i], seen));
		}
		return out as unknown as T;
	}

	if (value instanceof Map) {
		const out = new Map<unknown, unknown>();
		seen.set(obj, out);
		value.forEach((v, k) => {
			out.set(deepClone(k, seen), deepClone(v, seen));
		});
		return out as unknown as T;
	}

	if (value instanceof Set) {
		const out = new Set<unknown>();
		seen.set(obj, out);
		value.forEach((v) => {
			out.add(deepClone(v, seen));
		});
		return out as unknown as T;
	}

	const rec = value as Record<string, unknown>;
	const out: Record<string, unknown> = {};
	seen.set(obj, out);
	for (const key of Object.keys(rec)) {
		out[key] = deepClone(rec[key], seen);
	}
	return out as unknown as T;
}

const orig = {
	title: 'report',
	count: 3,
	err: null as string | null,
	when: new Date(1700000000000),
	re: /abc\d+/gi,
	nested: { arr: [1, { k: 'v' }] },
	tags: new Set(['a', 'b']),
	lookup: new Map<string, { score: number }>([['x', { score: 10 }]]),
};

const cloned = deepClone(orig);
cloned.nested.arr[0] = 99;
(cloned.nested.arr[1] as { k: string }).k = 'mutated';
cloned.tags.add('c');
cloned.lookup.get('x')!.score = 42;
console.log(
	'clone-iso:',
	orig.nested.arr[0],
	(orig.nested.arr[1] as { k: string }).k,
	orig.tags.size,
	orig.lookup.get('x')!.score,
	cloned.when.getTime() === orig.when.getTime(),
	cloned.when !== orig.when,
	cloned.re.source,
	cloned.re.flags,
	cloned.err === null,
);

const cyclic: Record<string, unknown> = { name: 'root' };
cyclic['self'] = cyclic;
const cyclicClone = deepClone(cyclic);
console.log('clone-cycle:', cyclicClone !== cyclic, cyclicClone['self'] === cyclicClone, cyclicClone['name']);

// 2. Structural object diff
interface DiffChange {
	path: string;
	kind: 'added' | 'removed' | 'changed';
	from?: unknown;
	to?: unknown;
}

function isPlainObject(v: unknown): v is Record<string, unknown> {
	return v !== null && typeof v === 'object' && !Array.isArray(v) && !(v instanceof Date) && !(v instanceof RegExp);
}

function diffObjects(a: Record<string, unknown>, b: Record<string, unknown>, prefix = ''): DiffChange[] {
	const changes: DiffChange[] = [];
	const keys = new Set<string>([...Object.keys(a), ...Object.keys(b)]);
	for (const k of [...keys].sort()) {
		const path = prefix ? `${prefix}.${k}` : k;
		const inA = k in a;
		const inB = k in b;
		if (!inA && inB) {
			changes.push({ path, kind: 'added', to: b[k] });
		} else if (inA && !inB) {
			changes.push({ path, kind: 'removed', from: a[k] });
		} else {
			const va = a[k];
			const vb = b[k];
			if (Object.is(va, vb)) continue;
			if (isPlainObject(va) && isPlainObject(vb)) {
				for (const sub of diffObjects(va, vb, path)) changes.push(sub);
			} else if (Array.isArray(va) && Array.isArray(vb) && JSON.stringify(va) === JSON.stringify(vb)) {
				continue;
			} else {
				changes.push({ path, kind: 'changed', from: va, to: vb });
			}
		}
	}
	return changes;
}

const left: Record<string, unknown> = {
	a: 1,
	b: null,
	c: 'keep',
	gone: true,
	nested: { x: 1, y: null, arr: [1, 2] },
};
const right: Record<string, unknown> = {
	a: 2,
	b: 'now-set',
	c: 'keep',
	added: [10],
	nested: { x: 1, y: null, z: 3, arr: [1, 2] },
};
console.log('diff:', JSON.stringify(diffObjects(left, right)));
