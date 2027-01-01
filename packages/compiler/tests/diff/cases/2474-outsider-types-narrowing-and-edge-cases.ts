// Outsider TypeScript torture test 8: type guards, narrowing, optional chaining + nullish coalescing, BigInt, TypedArrays, Date, bitwise.
interface Cat {
	kind: 'cat';
	meows: number;
}
interface Dog {
	kind: 'dog';
	barks: number;
}
type Pet = Cat | Dog;

function isCat(p: Pet): p is Cat {
	return p.kind === 'cat';
}
const pets: Pet[] = [
	{ kind: 'cat', meows: 3 },
	{ kind: 'dog', barks: 5 },
	{ kind: 'cat', meows: 1 },
];
const cats = pets.filter(isCat);
console.log('cats', cats.map((c) => c.meows).join(','));

interface DeepNode {
	id: string;
	child?: DeepNode | null;
	meta?: { label?: string | null; score?: number };
}
const root: DeepNode = { id: 'r', child: { id: 'c', meta: { label: null, score: 0 } } };
console.log('optChain', root.child?.meta?.label ?? 'none', root.child?.meta?.score ?? -1, root.child?.child?.id ?? 'leaf');

const bi = (1n << 62n) + 123456789n;
console.log('bigint', bi.toString(), (bi % 97n).toString());

const bytes = new Uint8Array([0xde, 0xad, 0xbe, 0xef]);
const hex = Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
console.log('hex', hex);

const dv = new DataView(bytes.buffer);
console.log('dvHex', dv.getUint32(0, false).toString(16), dv.getUint32(0, true).toString(16));

const d = new Date(Date.UTC(2026, 0, 15, 12, 30, 45));
console.log('date', d.toISOString(), d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate());

function fnv1a(str: string): number {
	let h = 0x811c9dc5;
	for (let i = 0; i < str.length; i++) {
		h ^= str.charCodeAt(i);
		h = Math.imul(h, 0x01000193);
	}
	return h >>> 0;
}
console.log('fnv1a', fnv1a('nativescript').toString(16));
