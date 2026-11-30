// Generic functions whose parameters name a type parameter only in a union with another type (`K | string`), held as
// any value: no native signature names it. One named directly in another parameter as well.
type Entry<K, V> = { key: K; value: V };
type OrText<T> = T | string;

const one: number = 1;
const two: number = 2;

function either<K>(x: K | string): string {
  return `${typeof x}:${String(x)}`;
}

function pick<K, V>(e: Entry<K, V> | K): string {
  return typeof e === 'object' && e !== null && 'key' in e ? `entry ${String(e.key)}` : `key ${String(e)}`;
}

function first<T>(x: T | T[]): T {
  return Array.isArray(x) ? x[0] : x;
}

function aliased<T>(x: OrText<T>, d: number): string {
  return typeof x === 'string' ? `text ${x}` : `other ${String(x)} ${d}`;
}

function tagged<K>(x: K | number, k: K): string {
  return `${String(x)}/${String(k)}/${x === k}`;
}

const n: number = first([one, two]);
const s: string = first('solo');
console.log(either(one), either('s'), either(true), pick({ key: 'e', value: 1 }), pick<string, number>('k'));
console.log(n + 1, s.toUpperCase(), aliased('t', one), aliased(true, two));
console.log(tagged('a', 'a'), tagged(two, 'b'));
