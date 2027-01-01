// RegExp match coerced to string[] (including ?? []) and typed object spreads preserving null/undefined fields.
function lex(s: string): string[] {
	return s.match(/\d+/g) ?? [];
}
console.log('lex', JSON.stringify(lex('1 22 3')), JSON.stringify(lex('abc')));

const singleMatch = 'foo=42'.match(/(\w+)=(\d+)/);
console.log('isArrayMatch', Array.isArray(singleMatch), Array.isArray('1 2'.match(/\d+/g)));
const asArr: string[] = (singleMatch as unknown as string[]) ?? [];
console.log('checkedMatch', JSON.stringify(asArr));

interface S {
	n: number;
	err: string | null;
}
const a: S = { n: 1, err: null };
console.log('spreadInline', JSON.stringify({ ...a, n: 2 }));

const b: S = { ...a, n: 2 };
console.log('spreadTyped', JSON.stringify(b), Object.keys(b).join(','), 'err' in b);

const bInferred = { ...a, n: 2 };
console.log('spreadInferred', JSON.stringify(bInferred));

const c: S = { ...a, err: 'fixed' };
console.log('spreadOverride', JSON.stringify(c));

const cPartial: Partial<S> = { n: 1, err: 'fixed' };
const d: S = { n: 0, err: null, ...cPartial };
console.log('spreadOverwriteNull', JSON.stringify(d));
const cNoErr: Partial<S> = { n: 5 };
const dKeep: S = { n: 0, err: null, ...cNoErr };
console.log('spreadKeepNull', JSON.stringify(dKeep));

let calls = 0;
function makeS(): S {
	calls++;
	return { n: 10, err: null };
}
const e: S = { ...makeS(), n: 20 };
console.log('spreadCallOnce', calls, JSON.stringify(e));

interface Opt {
	a: number;
	b?: string | null;
}
const oNull: Opt = { a: 1, b: null };
const oUndef: Opt = { a: 2, b: undefined };
const oAbsent: Opt = { a: 3 };
const c1: Opt = { ...oNull, a: 10 };
const c2: Opt = { ...oUndef, a: 20 };
const c3: Opt = { ...oAbsent, a: 30 };
console.log('optNull', JSON.stringify(c1), Object.keys(c1).join(','));
console.log('optUndef', JSON.stringify(c2), Object.keys(c2).join(','), 'b' in c2);
console.log('optAbsent', JSON.stringify(c3), Object.keys(c3).join(','), 'b' in c3);

const dynPatch: any = { n: 9, err: null };
const fromDyn: S = { ...dynPatch };
console.log('spreadDyn', JSON.stringify(fromDyn));
