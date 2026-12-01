// @experimental-decorators
function memoize(_target: object, key: string, descriptor: PropertyDescriptor) {
	let fnKey: 'value' | 'get' | null = null;
	let fn: Function | null = null;
	if (typeof descriptor.value === 'function') {
		fnKey = 'value';
		fn = descriptor.value;
	} else if (typeof descriptor.get === 'function') {
		fnKey = 'get';
		fn = descriptor.get;
	}
	if (!fn) throw new Error('not supported');
	const memoizeKey = `$memoize$${key}`;
	descriptor[fnKey!] = function (this: any, ...args: unknown[]) {
		if (!this.hasOwnProperty(memoizeKey)) {
			Object.defineProperty(this, memoizeKey, {
				configurable: false,
				enumerable: false,
				writable: false,
				value: fn!.apply(this, args),
			});
		}
		return this[memoizeKey];
	};
}

class Counter {
	getterRuns = 0;
	optRuns = 0;
	methodRuns = 0;
	readonly prefix: string;

	constructor(prefix: string) {
		this.prefix = prefix;
	}

	@memoize
	get label(): string {
		this.getterRuns++;
		return `${this.prefix}:${this.getterRuns}`;
	}

	@memoize
	get maybeEmpty(): string | undefined {
		this.optRuns++;
		return undefined;
	}

	@memoize
	compute(): number {
		this.methodRuns++;
		return this.prefix.length * 10 + this.methodRuns;
	}
}

const a = new Counter('alpha');
const b = new Counter('beta');
console.log('a-get', a.label, a.label, a.getterRuns);
console.log('b-get', b.label, b.label, b.getterRuns);
console.log('a-opt', a.maybeEmpty, a.maybeEmpty, a.optRuns);
console.log('a-fn', a.compute(), a.compute(), a.methodRuns);
console.log('b-fn', b.compute(), b.compute(), b.methodRuns);
