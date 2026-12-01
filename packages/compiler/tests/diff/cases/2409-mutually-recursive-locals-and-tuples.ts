// Mutually recursive local functions (including default params), union-of-tuples return destructuring,
// void brand fields, deferred nullable fields read in merged namespaces, static fallback on || RHS,
// field + getX/setX JVM clash, and >96-property homogeneous object literal lowered to JSRecord.
function runRecursiveParser(tokens: string[]): string[] {
	let idx = 0;
	const log: string[] = [];

	function scanNext(): string {
		if (idx >= tokens.length) {
			handleError('eof');
			return '';
		}
		return tokens[idx++];
	}

	function handleError(msg: string, skip: string[] = []): void {
		log.push(`err:${msg}:${skip.length}`);
		if (skip.length > 0) {
			scanNext();
		}
	}

	function parseList(): string {
		const items: string[] = [];
		while (idx < tokens.length && tokens[idx] !== ']') {
			items.push(parseValue());
		}
		if (idx < tokens.length) idx++;
		return `[${items.join(',')}]`;
	}

	function parseValue(): string {
		const tok = scanNext();
		if (tok === '[') return parseList();
		return tok;
	}

	log.push(parseValue());
	return log;
}

function splitPair(s: string): [string, string] | [null, null] {
	const eq = s.indexOf('=');
	if (eq < 0) return [null, null];
	return [s.slice(0, eq), s.slice(eq + 1)];
}

class Inner {
	private _brand: void = undefined;
	constructor(public readonly v: number) {}
}

class Holder {
	readonly inner: Inner;
	constructor(v: number) {
		this.inner = new Inner(v);
	}
	static readonly fallback = new Holder(99);
	static pick(maybe: Holder | null): Holder {
		return maybe || Holder.fallback;
	}
}
namespace Holder {
	export function read(h: Holder): number {
		return h.inner.v;
	}
}

class CallbackBox {
	private handler: (n: number) => number;
	constructor() {
		this.handler = (n) => n * 2;
	}
	getHandler(): (n: number) => number {
		return this.handler;
	}
	setHandler(fn: (n: number) => number): void {
		this.handler = fn;
	}
}

interface Entry {
	id: number;
}
const BIG: Record<string, Entry> = {
	k00: { id: 0 }, k01: { id: 1 }, k02: { id: 2 }, k03: { id: 3 }, k04: { id: 4 },
	k05: { id: 5 }, k06: { id: 6 }, k07: { id: 7 }, k08: { id: 8 }, k09: { id: 9 },
	k10: { id: 10 }, k11: { id: 11 }, k12: { id: 12 }, k13: { id: 13 }, k14: { id: 14 },
	k15: { id: 15 }, k16: { id: 16 }, k17: { id: 17 }, k18: { id: 18 }, k19: { id: 19 },
	k20: { id: 20 }, k21: { id: 21 }, k22: { id: 22 }, k23: { id: 23 }, k24: { id: 24 },
	k25: { id: 25 }, k26: { id: 26 }, k27: { id: 27 }, k28: { id: 28 }, k29: { id: 29 },
	k30: { id: 30 }, k31: { id: 31 }, k32: { id: 32 }, k33: { id: 33 }, k34: { id: 34 },
	k35: { id: 35 }, k36: { id: 36 }, k37: { id: 37 }, k38: { id: 38 }, k39: { id: 39 },
	k40: { id: 40 }, k41: { id: 41 }, k42: { id: 42 }, k43: { id: 43 }, k44: { id: 44 },
	k45: { id: 45 }, k46: { id: 46 }, k47: { id: 47 }, k48: { id: 48 }, k49: { id: 49 },
	k50: { id: 50 }, k51: { id: 51 }, k52: { id: 52 }, k53: { id: 53 }, k54: { id: 54 },
	k55: { id: 55 }, k56: { id: 56 }, k57: { id: 57 }, k58: { id: 58 }, k59: { id: 59 },
	k60: { id: 60 }, k61: { id: 61 }, k62: { id: 62 }, k63: { id: 63 }, k64: { id: 64 },
	k65: { id: 65 }, k66: { id: 66 }, k67: { id: 67 }, k68: { id: 68 }, k69: { id: 69 },
	k70: { id: 70 }, k71: { id: 71 }, k72: { id: 72 }, k73: { id: 73 }, k74: { id: 74 },
	k75: { id: 75 }, k76: { id: 76 }, k77: { id: 77 }, k78: { id: 78 }, k79: { id: 79 },
	k80: { id: 80 }, k81: { id: 81 }, k82: { id: 82 }, k83: { id: 83 }, k84: { id: 84 },
	k85: { id: 85 }, k86: { id: 86 }, k87: { id: 87 }, k88: { id: 88 }, k89: { id: 89 },
	k90: { id: 90 }, k91: { id: 91 }, k92: { id: 92 }, k93: { id: 93 }, k94: { id: 94 },
	k95: { id: 95 }, k96: { id: 96 }, k97: { id: 97 }, k98: { id: 98 }, k99: { id: 99 },
};
const BIG_LIT = {
	k00: { id: 0 }, k01: { id: 1 }, k02: { id: 2 }, k03: { id: 3 }, k04: { id: 4 },
	k05: { id: 5 }, k06: { id: 6 }, k07: { id: 7 }, k08: { id: 8 }, k09: { id: 9 },
	k10: { id: 10 }, k11: { id: 11 }, k12: { id: 12 }, k13: { id: 13 }, k14: { id: 14 },
	k15: { id: 15 }, k16: { id: 16 }, k17: { id: 17 }, k18: { id: 18 }, k19: { id: 19 },
	k20: { id: 20 }, k21: { id: 21 }, k22: { id: 22 }, k23: { id: 23 }, k24: { id: 24 },
	k25: { id: 25 }, k26: { id: 26 }, k27: { id: 27 }, k28: { id: 28 }, k29: { id: 29 },
	k30: { id: 30 }, k31: { id: 31 }, k32: { id: 32 }, k33: { id: 33 }, k34: { id: 34 },
	k35: { id: 35 }, k36: { id: 36 }, k37: { id: 37 }, k38: { id: 38 }, k39: { id: 39 },
	k40: { id: 40 }, k41: { id: 41 }, k42: { id: 42 }, k43: { id: 43 }, k44: { id: 44 },
	k45: { id: 45 }, k46: { id: 46 }, k47: { id: 47 }, k48: { id: 48 }, k49: { id: 49 },
	k50: { id: 50 }, k51: { id: 51 }, k52: { id: 52 }, k53: { id: 53 }, k54: { id: 54 },
	k55: { id: 55 }, k56: { id: 56 }, k57: { id: 57 }, k58: { id: 58 }, k59: { id: 59 },
	k60: { id: 60 }, k61: { id: 61 }, k62: { id: 62 }, k63: { id: 63 }, k64: { id: 64 },
	k65: { id: 65 }, k66: { id: 66 }, k67: { id: 67 }, k68: { id: 68 }, k69: { id: 69 },
	k70: { id: 70 }, k71: { id: 71 }, k72: { id: 72 }, k73: { id: 73 }, k74: { id: 74 },
	k75: { id: 75 }, k76: { id: 76 }, k77: { id: 77 }, k78: { id: 78 }, k79: { id: 79 },
	k80: { id: 80 }, k81: { id: 81 }, k82: { id: 82 }, k83: { id: 83 }, k84: { id: 84 },
	k85: { id: 85 }, k86: { id: 86 }, k87: { id: 87 }, k88: { id: 88 }, k89: { id: 89 },
	k90: { id: 90 }, k91: { id: 91 }, k92: { id: 92 }, k93: { id: 93 }, k94: { id: 94 },
	k95: { id: 95 }, k96: { id: 96 }, k97: { id: 97 }, k98: { id: 98 }, k99: { id: 99 },
};

console.log(runRecursiveParser(['[', 'a', '[', 'b', 'c', ']', ']']).join('|'));
const [k1, v1] = splitPair('foo=bar');
const [k2, v2] = splitPair('nope');
console.log(k1, v1, k2 === null, v2 === null);
console.log(Holder.read(Holder.pick(new Holder(7))), Holder.read(Holder.pick(null)));
const box = new CallbackBox();
console.log(box.getHandler()(5));
box.setHandler((n) => n + 10);
console.log(box.getHandler()(5));
console.log(BIG['k42'].id, BIG_LIT.k99.id, Object.keys(BIG_LIT).length);
