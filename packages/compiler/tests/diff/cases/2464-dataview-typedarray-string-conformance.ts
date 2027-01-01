// DataView index-before-value checks, TypedArray optional/null/join/toSorted/with/BigInt-reduce, and String coercions.
const dv = new DataView(new ArrayBuffer(8), 0);
const poisoned: any = {
	valueOf() {
		throw new Error('valueOf called');
	},
};
for (const method of ['setInt8', 'setUint8', 'setInt16', 'setUint16', 'setInt32', 'setUint32', 'setFloat32', 'setFloat64'] as const) {
	let caught = '';
	try {
		(dv as any)[method](-1.5, poisoned);
	} catch (e: any) {
		caught = e.name;
	}
	console.log('dv', method, caught);
}
let typedDvCaught = '';
try {
	dv.setFloat32(-1.5, poisoned);
} catch (e: any) {
	typedDvCaught = e.name;
}
console.log('dvTyped', typedDvCaught);

const taCopy = new Int32Array([0, 1, 2, 3]);
console.log('copyWithinNull', Array.from(taCopy.copyWithin(1, 0, null as any)).join(','));

const taFill = new Int32Array([1, 2, 3, 4]);
console.log('fillNull', Array.from(taFill.fill(9, 0, null as any)).join(','));

const taLast = new Int32Array([0, 1]);
console.log('lastIndexOfNullUndef', taLast.lastIndexOf(1, null as any), taLast.lastIndexOf(1, undefined), taLast.lastIndexOf(1));

const taJoin = new Int32Array([1, 2, 3]);
console.log('joinValueOf', taJoin.join({ toString: undefined, valueOf() { return 'bar'; } } as any));
let joinSymCaught = '';
try {
	taJoin.join(Symbol('sep') as any);
} catch (e: any) {
	joinSymCaught = e.name;
}
console.log('joinSym', joinSymCaught);

let toSortedNullCaught = '';
try {
	taJoin.toSorted(null as any);
} catch (e: any) {
	toSortedNullCaught = e.name;
}
console.log('toSortedNull', toSortedNullCaught);

const dynTa: any = new Int32Array([1, 2, 3]);
console.log('dynWith', Array.from(dynTa.with(1, 99) as Int32Array).join(','));

let biCalls = 0;
let biResult: any = undefined;
biResult = (new BigInt64Array([1n, 2n, 3n]) as any).reduce(function () {
	biCalls++;
	if (biCalls === 2) return 42;
});
console.log('biReduce', biResult, typeof biResult);

const noCoerce: any = Object.create(null);
for (const m of ['charAt', 'charCodeAt'] as const) {
	let caught = '';
	try {
		m === 'charAt' ? ''.charAt(noCoerce) : ''.charCodeAt(noCoerce);
	} catch (e: any) {
		caught = e.name;
	}
	console.log('strCoerce', m, caught);
}
console.log('includesLen', 'word'.includes.length);
console.log('strIndexNull', 'gnulluna'.indexOf(null as any), 'gnullunazzgnull'.lastIndexOf(null as any));
console.log(
	'replaceAllValOf',
	'aa'.replaceAll('a', {
		[Symbol.toPrimitive]: undefined,
		toString: undefined,
		valueOf() {
			return 'z';
		},
	} as any),
);
