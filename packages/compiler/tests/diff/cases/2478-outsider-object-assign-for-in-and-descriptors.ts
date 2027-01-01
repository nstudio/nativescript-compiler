// Outsider torture suite (Round 2): Object.assign, for..in, key ordering, Object.keys/values/entries, freeze/seal.

// 1. Key ordering: integer-like keys sorted ascending first, then string keys in insertion order
const ordered: Record<string, number> = {};
ordered['b'] = 1;
ordered['2'] = 2;
ordered['a'] = 3;
ordered['10'] = 4;
ordered['1'] = 5;
ordered['0'] = 6;
console.log('key-order:', Object.keys(ordered).join(','), Object.values(ordered).join(','));

// 2. Object.assign with null/undefined sources and typed target shapes
interface Profile {
	name: string;
	bio: string | null;
	score: number;
}
const p: Profile = { name: 'Ada', bio: 'mathematician', score: 10 };
Object.assign(p, null, undefined, { bio: null, score: 20 });
console.log('assign-shape:', JSON.stringify(p), p.bio === null);

const merged: Record<string, number | null> = Object.assign({ a: 1, b: null as number | null }, { b: 2, c: null as number | null }, undefined);
console.log('assign-rec:', JSON.stringify(merged));

// 3. for..in over typed objects, records, and arrays
const obj = { x: 10, y: 20, z: 30 };
const forInObj: string[] = [];
for (const k in obj) {
	forInObj.push(`${k}=${obj[k as keyof typeof obj]}`);
}
console.log('for-in-obj:', forInObj.join(','));

const rec: Record<string, string> = { first: 'a', second: 'b' };
const forInRec: string[] = [];
for (const k in rec) {
	forInRec.push(`${k}:${rec[k]}`);
}
console.log('for-in-rec:', forInRec.join(','));

const arr = ['p', 'q', 'r'];
const forInArr: string[] = [];
for (const idx in arr) {
	forInArr.push(`${idx}:${arr[Number(idx)]}`);
}
console.log('for-in-arr:', forInArr.join(','));

// 4. Object.entries / keys / values on class instance (own enumerable properties only, no methods)
class Point {
	x: number;
	y: number;
	constructor(x: number, y: number) {
		this.x = x;
		this.y = y;
	}
	dist(): number {
		return Math.hypot(this.x, this.y);
	}
}
const pt = new Point(3, 4);
console.log('class-keys:', Object.keys(pt).join(','), JSON.stringify(Object.entries(pt)), pt.dist());

// 5. Object.freeze & Object.isFrozen
const frozen = Object.freeze({ mode: 'strict', retries: 3 });
console.log('frozen:', Object.isFrozen(frozen), Object.isSealed(frozen), frozen.mode, frozen.retries);
try {
	(frozen as { retries: number }).retries = 9;
	console.log('frozen-write: no-throw');
} catch (e) {
	console.log('frozen-write:', e instanceof TypeError, frozen.retries);
}
