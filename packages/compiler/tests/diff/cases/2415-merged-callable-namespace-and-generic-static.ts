// Merged callable interface + namespace (VS Code `Event<T>`), generic class with static stored field,
// and parenthesized assignment expression into a nullable typed local (`while ((chunk = read()) !== null)`).

interface Event<T> {
	(listener: (e: T) => void): number;
}

namespace Event {
	export const None: Event<any> = () => 0;
	export function map<I, O>(event: Event<I>, mapFn: (i: I) => O): Event<O> {
		return (listener: (e: O) => void) => event((v) => listener(mapFn(v)));
	}
}

class Holder<T> {
	static created = 0;
	constructor(public value: T) {
		Holder.created++;
	}
}

const source: Event<number> = (cb) => {
	cb(21);
	return 1;
};
const doubled = Event.map(source, (n) => n * 2);
let seen = 0;
const token = doubled((v) => {
	seen = v;
});
console.log(`event:${seen}:${token}:${Event.None(() => {})}`);

const a = new Holder<string>('alpha');
const b = new Holder<number>(42);
console.log(`holder:${a.value}:${b.value}:${Holder.created}`);

const items: (string | null)[] = ['one', 'two', null];
let idx = 0;
const read = (): string | null => items[idx++] ?? null;
let chunk: string | null;
const parts: string[] = [];
while ((chunk = read()) !== null) {
	parts.push(chunk);
}
console.log(`chunks:${parts.join(',')}`);
