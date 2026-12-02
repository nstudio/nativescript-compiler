// String.prototype.normalize, implements Map/Set callback identity + super default-arg padding
// + unused generic type-guard erasure + multi-letter type-parameter cast + holey object arrays (`new Array<T>(n)`).

// 1. String.prototype.normalize
const decomposed = 'e\u0301';
const composed = '\u00e9';
console.log('norm-eq', decomposed.normalize() === composed, decomposed.normalize('NFC') === composed, composed.normalize('NFD') === decomposed);
console.log('norm-compat', '\ufb01'.normalize('NFKC'), '\u212b'.normalize('NFC') === '\u00c5', 'cafe\u0301'.normalize(undefined).length);
let normErr = 'none';
try {
	'abc'.normalize('INVALID');
} catch (e: any) {
	normErr = e.name;
}
console.log('norm-err', normErr);

// 2. implements Map<K, V>, super default-arg padding, unused generic type-guard, multi-letter type param, non-void forEach ref
const enum TouchMode {
	None = 0,
	AsNew = 1,
}

class BaseLinked<K, V> implements Map<K, V> {
	private _inner = new Map<K, V>();
	readonly [Symbol.toStringTag] = 'BaseLinked';
	get size(): number {
		return this._inner.size;
	}
	clear(): void {
		this._inner.clear();
	}
	delete(key: K): boolean {
		return this._inner.delete(key);
	}
	get(key: K): V | undefined {
		return this._inner.get(key);
	}
	has(key: K): boolean {
		return this._inner.has(key);
	}
	set(key: K, value: V, _touch: TouchMode = TouchMode.None): this {
		this._inner.set(key, value);
		return this;
	}
	forEach(cb: (value: V, key: K, map: Map<K, V>) => void, thisArg?: any): void {
		for (const [k, v] of this._inner) {
			if (thisArg !== undefined) cb.call(thisArg, v, k, this);
			else cb(v, k, this);
		}
	}
	entries(): MapIterator<[K, V]> {
		return this._inner.entries();
	}
	keys(): MapIterator<K> {
		return this._inner.keys();
	}
	values(): MapIterator<V> {
		return this._inner.values();
	}
	[Symbol.iterator](): MapIterator<[K, V]> {
		return this._inner[Symbol.iterator]();
	}
}

class MiddleCache<K, V> extends BaseLinked<K, V> {
	override set(key: K, value: V): this {
		super.set(key, value, TouchMode.AsNew);
		return this;
	}
}

class LeafCache<K, V> extends MiddleCache<K, V> {
	override set(key: K, value: V): this {
		super.set(key, value);
		return this;
	}
}

function isEntryList<T>(arg: BaseLinked<string, T> | ((x: string) => string) | readonly (readonly [string, T])[] | undefined): arg is readonly (readonly [string, T])[] {
	return Array.isArray(arg);
}

class FluentSet {
	items: string[] = [];
	constructor(initial?: readonly string[]) {
		if (initial) initial.forEach(this.add, this);
	}
	add(v: string): this {
		this.items.push(v);
		return this;
	}
}

class NKeyBox<TValue> {
	private store = new Map<string, any>();
	put(k: string, v: TValue): void {
		this.store.set(k, v);
	}
	read(k: string): TValue | undefined {
		return this.store.get(k) as TValue | undefined;
	}
}

const cache = new LeafCache<string, number>();
cache.set('a', 1).set('b', 2);
const seen: string[] = [];
cache.forEach((v, k, m) => {
	seen.push(`${k}=${v}:${m === cache}:${m.size}`);
});
console.log('cache', seen.join(','), isEntryList([['x', 1]]), isEntryList(cache));

const fs = new FluentSet(['p', 'q', 'r']);
console.log('fluent', fs.items.join('-'));

const nbox = new NKeyBox<string>();
nbox.put('k', 'hello');
console.log('nbox', nbox.read('k'), nbox.read('missing') === undefined);

// 3. Holey array of non-optional object class (`new Array<DiffItem>(n)`) copied via generic helper
class DiffItem {
	constructor(public readonly start: number, public readonly len: number) {}
}

function copyInto<T>(src: T[], srcIdx: number, dst: T[], dstIdx: number, count: number): void {
	for (let i = 0; i < count; i++) {
		dst[dstIdx + i] = src[srcIdx + i];
	}
}

function mergeItems(left: DiffItem[], right: DiffItem[]): DiffItem[] {
	const result = new Array<DiffItem>(left.length + right.length);
	copyInto(left, 0, result, 0, left.length);
	copyInto(right, 0, result, left.length, right.length);
	return result;
}

const merged = mergeItems([new DiffItem(1, 2)], [new DiffItem(5, 3), new DiffItem(9, 1)]);
console.log('merged', merged.length, merged.map((d) => `${d.start}+${d.len}`).join(','));
