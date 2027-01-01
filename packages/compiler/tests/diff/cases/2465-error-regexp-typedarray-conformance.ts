// Error.prototype.toString, ArrayBuffer prototype, TypedArray Symbol/ToPrimitive, and RegExp lastIndex / throwing ToString.
console.log('errEmpty', Error.prototype.toString.call({}));
console.log('errNameOnly', Error.prototype.toString.call({ name: 'Custom' }));
console.log('errMsgOnly', Error.prototype.toString.call({ message: 'boom' }));
console.log('errBoth', Error.prototype.toString.call({ name: 'Custom', message: 'boom' }));
console.log('errEmptyName', Error.prototype.toString.call({ name: '', message: 'boom' }));
console.log('errEmptyMsg', Error.prototype.toString.call({ name: 'Custom', message: '' }));

let errPrimCaught = '';
try {
	Error.prototype.toString.call({ message: { valueOf: undefined, toString: undefined } });
} catch (e: any) {
	errPrimCaught = e.name;
}
console.log('errPrim', errPrimCaught);

console.log('abProto', Object.getPrototypeOf(new ArrayBuffer(4)) === ArrayBuffer.prototype);

let symTaCaught = '';
try {
	new Int8Array(Symbol('1') as any);
} catch (e: any) {
	symTaCaught = e.name;
}
console.log('symTa', symTaCaught);

const taPrim = new Float64Array(1);
(taPrim as any)[Symbol.toPrimitive] = () => 7;
console.log('taToPrim', Number(taPrim));

let gets = 0;
const counter: any = {
	valueOf() {
		gets++;
		return 0;
	},
};
const reNonGlobal = /a/;
reNonGlobal.lastIndex = counter;
console.log('reExecFail', reNonGlobal.exec('nbc'), reNonGlobal.lastIndex === counter, gets);

let getsG = 0;
const counterG: any = {
	valueOf() {
		getsG++;
		return 2;
	},
};
const reGlobal = /a/g;
reGlobal.lastIndex = counterG;
console.log('reExecGlobalFail', reGlobal.exec('nbc'), reGlobal.lastIndex, getsG);

let reExecThrow = '';
try {
	/[a-z]/.exec({
		toString: undefined,
		valueOf() {
			throw 'invalof';
		},
	} as any);
} catch (e) {
	reExecThrow = String(e);
}
console.log('reExecThrow', reExecThrow);

let reTestThrow = '';
try {
	/[a-z]/.test({
		toString() {
			throw 'intostr';
		},
	} as any);
} catch (e) {
	reTestThrow = String(e);
}
console.log('reTestThrow', reTestThrow);
