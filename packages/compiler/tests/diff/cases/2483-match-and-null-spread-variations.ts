// Variations near regex .match() and null-preserving typed object spreads.

// 1. Non-global match with capturing groups, index, and named groups
function parsePair(s: string): [string, number, number] | null {
	const m = s.match(/(\w+)=(\d+)/);
	if (!m) return null;
	return [m[1], Number(m[2]), m.index ?? -1];
}
console.log('pair:', JSON.stringify([parsePair('foo=42'), parsePair('no match')]));

function parseNamed(s: string): string {
	const m = s.match(/(?<key>\w+):(?<val>\d+)/);
	return m?.groups ? `${m.groups.key}->${m.groups.val}` : 'miss';
}
console.log('named:', parseNamed('port:8080'), parseNamed('nope'));

// 2. matchAll spread + global match mapped
function allPairs(s: string): string[] {
	return [...s.matchAll(/(\w+):(\d+)/g)].map((m) => `${m[1]}=${m[2]}`);
}
console.log('matchAll:', JSON.stringify(allPairs('a:1 b:22 c:333')));

function paddedNums(s: string): string[] {
	const m = s.match(/\d+/g);
	return m ? m.map((x) => x.padStart(3, '0')) : [];
}
console.log('padded:', JSON.stringify([paddedNums('7 42 100'), paddedNums('none')]));

// 3. Nested null-spread + Partial<S> patch + generic spread preserving null
interface Inner {
	code: number;
	err: string | null;
}
interface Outer {
	id: string;
	inner: Inner;
	note: string | null;
}

const o0: Outer = { id: 'o1', inner: { code: 200, err: null }, note: null };
const o1: Outer = { ...o0, inner: { ...o0.inner, code: 500 } };
const o2: Outer = { ...o1, inner: { ...o1.inner, err: 'fail' }, note: 'logged' };
const o3: Outer = { ...o2, inner: { ...o2.inner, err: null }, note: null };
console.log('nested-spread:', JSON.stringify(o1), JSON.stringify(o2), JSON.stringify(o3));

function patchOuter(base: Outer, patch: Partial<Outer>): Outer {
	return { ...base, ...patch };
}
console.log('partial-spread:', JSON.stringify(patchOuter(o2, { note: null })), JSON.stringify(patchOuter(o0, { id: 'o9' })));

function setErr<T extends { id: string; err: string | null }>(item: T, err: string | null): T {
	return { ...item, err };
}
const item0 = { id: 'i1', err: 'bad' as string | null, extra: 7 };
const item1 = setErr(item0, null);
console.log('generic-spread:', JSON.stringify(item1), item1.err === null, 'err' in item1);

// 4. Match stored on an object/class field and read back as string[]
interface TokenBox {
	tokens: string[];
}
const box: TokenBox = { tokens: 'x1 y22 z333'.match(/\d+/g) ?? [] };
const emptyBox: TokenBox = { tokens: 'abc'.match(/\d+/g) ?? [] };
console.log('box:', JSON.stringify(box), JSON.stringify(emptyBox));
