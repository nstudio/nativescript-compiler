// @app-lenient
// A class's accessor read off its prototype by `Object.getOwnPropertyDescriptor`, then an accessor of the same key
// defined on one instance over it, which calls the prototype's: reads and writes by key and through the class's type
// reach the instance's accessor, other instances keep the class's, and the object holds a symbol-keyed value.
const backing = Symbol('backing');
class TextNodeImpl {
	readonly nodeType = 3;
	#data: string;
	constructor(text: string) {
		this.#data = text;
	}
	get data(): string {
		return this.#data;
	}
	set data(value: string) {
		this.#data = value;
	}
}
function install(node: any, log: string[]) {
	node[backing] = { value: node.data };
	let proto = Object.getPrototypeOf(node);
	let desc: PropertyDescriptor | undefined;
	while (proto && !desc) {
		desc = Object.getOwnPropertyDescriptor(proto, 'data');
		proto = Object.getPrototypeOf(proto);
	}
	console.log('found', !!desc, typeof desc!.get, typeof desc!.set, desc!.enumerable, desc!.configurable);
	if (!desc || !desc.set) return;
	Object.defineProperty(node, 'data', {
		configurable: true,
		get() {
			return 'via:' + desc!.get!.call(this);
		},
		set(value: any) {
			desc!.set!.call(this, value);
			const b = this[backing];
			if (b) b.value = value;
			log.push(`set ${value}`);
		},
	});
}
const node = new TextNodeImpl('a');
const other = new TextNodeImpl('x');
const log: string[] = [];
install(node, log);
const untyped: any = node;
untyped.data = 'b';
console.log(untyped.data, untyped[backing].value, log.join(','));
node.data = 'c';
console.log(node.data, untyped[backing].value, log.join(','));
other.data = 'y';
console.log(other.data, (other as any)[backing], log.length);
const own = Object.getOwnPropertyDescriptor(node, 'data')!;
console.log(typeof own.get, typeof own.set, own.enumerable, Object.prototype.hasOwnProperty.call(node, 'data'), Object.prototype.hasOwnProperty.call(other, 'data'));
console.log(Object.keys(node).join(','), JSON.stringify(node));
