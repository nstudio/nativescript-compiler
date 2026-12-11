// Prototype cache invalidation on define/update/delete, O(1) symbol `in` without getter invocation,
// and multi-field Object.keys order (including a `first` field and optional/inherited fields).
const KNOWN = Symbol('known');
const MISSING = Symbol('missing');
const PROTO_SYM = Symbol('protoSym');

class Base {
	first = 10;
	optBase?: string;
	getterCalls = 0;
	get dangerous(): string {
		this.getterCalls++;
		return 'ran';
	}
}

class Child extends Base {
	second = 20;
	optChild?: number;
	[KNOWN] = 'yes';
	constructor(withOpt: boolean) {
		super();
		if (withOpt) {
			this.optBase = 'b';
			this.optChild = 42;
		}
	}
}

const a = new Child(false);
const b = new Child(true);

// 1. Multi-field Object.keys order (including `first` field and optional fields) without running getters.
console.log('keys-a:', Object.keys(a).join(','));
console.log('keys-b:', Object.keys(b).join(','));

// 2. Symbol `in` check for known & unknown symbols must never invoke getters.
console.log('has-known:', KNOWN in a);
console.log('has-missing:', MISSING in a);
console.log('getter-calls:', a.getterCalls);

// 3. Prototype mutation & invalidation: miss -> define -> hit -> redefine -> hit -> delete -> miss.
console.log('proto-before:', (a as any).extra, PROTO_SYM in a);
Object.defineProperty(Base.prototype, 'extra', {
	value: 'v1',
	writable: true,
	configurable: true,
	enumerable: true,
});
(Base.prototype as any)[PROTO_SYM] = 'ps1';
console.log('proto-v1:', (a as any).extra, (b as any).extra, PROTO_SYM in a, (a as any)[PROTO_SYM]);

Object.defineProperty(Base.prototype, 'extra', {
	get(this: Base) {
		return `g:${this.first}`;
	},
	configurable: true,
	enumerable: true,
});
console.log('proto-getter:', (a as any).extra);

delete (Base.prototype as any).extra;
delete (Base.prototype as any)[PROTO_SYM];
console.log('proto-deleted:', (a as any).extra, 'extra' in a, PROTO_SYM in a);
