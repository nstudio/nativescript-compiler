// Sparse Array sort/map/flat, Function.prototype.apply array-likes & errors, and bound function metadata.
const sparseSort: any[] = new Array(3);
sparseSort[2] = 'b';
sparseSort[1] = undefined;
sparseSort.sort();
console.log('sort', sparseSort.length, sparseSort[0], 0 in sparseSort, 1 in sparseSort, 2 in sparseSort);

const numSparse: number[] = new Array<number>(3);
numSparse[2] = 10;
numSparse[0] = 2;
numSparse.sort((a, b) => a - b);
console.log('numSort', numSparse.length, numSparse[0], numSparse[1], 2 in numSparse);

const shrinkSrc = [1, 2, 3, 4, 5];
let shrinkCalls = 0;
const shrinkMapped = shrinkSrc.map((v) => {
	shrinkSrc.length = 2;
	shrinkCalls++;
	return v * 10;
});
console.log('mapShrink', shrinkMapped.length, shrinkCalls, shrinkMapped[0], shrinkMapped[1], 2 in shrinkMapped, shrinkMapped[2]);

const holeSrc: any[] = new Array(3);
holeSrc[0] = 1;
holeSrc[2] = 3;
const holeMapped = holeSrc.map((v) => (v as number) + 1);
console.log('mapHole', holeMapped.length, 0 in holeMapped, 1 in holeMapped, 2 in holeMapped, holeMapped[0], holeMapped[2]);

const nested: any[] = [1, [2, [3]]];
console.log('flatUndef', JSON.stringify(nested.flat(undefined as any)));
console.log('flatStr', JSON.stringify(nested.flat('TestString' as any)));
console.log('flatObj', JSON.stringify(nested.flat({} as any)));
console.log('flatOne', JSON.stringify(nested.flat('1' as any)));
const holeInner: any[] = new Array(3);
holeInner[0] = 2;
holeInner[2] = 3;
const holeNested: any[] = new Array(3);
holeNested[0] = 1;
holeNested[2] = holeInner;
console.log('flatHoles', JSON.stringify(holeNested.flat()));

function sum3(a: any, b: any, c: any) {
	return [a, b, c].join(':');
}
console.log('applyArrLike', sum3.apply(null, { length: 3, 0: 'x', 1: 'y', 2: 'z' } as any));
for (const bad of [true, NaN, 'abc', Symbol('s')] as any[]) {
	let caught = '';
	try {
		sum3.apply(null, bad);
	} catch (e: any) {
		caught = e.name;
	}
	console.log('applyBad', typeof bad, caught);
}
let getterCaught = '';
try {
	(function () {}).apply(null, {
		get length() {
			throw new RangeError('boom');
		},
	} as any);
} catch (e: any) {
	getterCaught = `${e.name}:${e.message}`;
}
console.log('applyGetter', getterCaught);

function target3(a: number, b: number, c: number) {
	return a + b + c;
}
console.log('bindLen', target3.bind(null, 1).length, target3.bind(null, 1, 2, 3).length, (target3 as any).bind(null, 1, 2, 3, 4).length);
console.log('bindName', target3.bind(null).name);

const customFn: any = Object.defineProperty(function () {}, 'name', { value: 42 });
console.log('bindNonStrName', customFn.bind().name);
const delResult = delete customFn.name;
console.log('deleteDefinedName', delResult, Object.prototype.hasOwnProperty.call(customFn, 'name'));
