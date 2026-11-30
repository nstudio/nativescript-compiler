// A generic function whose type parameters its parameters name only as arguments of a generic object type (`Entry<K, V>`),
// whose fields are held erased: no native signature names them, so the function is not native generic over them.
type Entry<K, V> = { key: K; value: V };
interface Pair<A, B> {
  first: A;
  second: B;
}

const five: number = 5;
const six: number = 6;

class Box {
  constructor(readonly label: string) {}
}

function show<K, V>(e: Entry<K, V>): string {
  return `${String(e.key)}=${String(e.value)}`;
}

function keyOf<K, V>(e: Entry<K, V>): K {
  return e.key;
}

function cast<K, V>(e: Entry<K, V>, x: unknown): string {
  const k = x as K;
  const v = e.value as V;
  return `${String(k)}/${String(v)}`;
}

function kind<K, V>(e: Entry<K, V>): string {
  const boxed = e.value instanceof Box ? e.value.label : 'plain';
  return `${typeof e.key}:${typeof e.value}:${boxed}`;
}

function inner<T>(x: T): string {
  return `<${String(x)}>`;
}

function outer<K, V>(e: Entry<K, V>): string {
  return `${show<K, V>(e)} ${show(e)} ${inner(e.key)} ${inner<V>(e.value)}`;
}

function same<K, V>(e: Entry<K, V>, key: K): boolean {
  return e.key === key;
}

function workaround<K, V>(e: Entry<K, V>, key: K, value: V): string {
  return `${String(e.key)}=${String(e.value)}|${e.key === key}|${e.value === value}`;
}

function keys<K, V>(es: Entry<K, V>[]): string {
  return es.map((e) => String(e.key)).join(',');
}

function maybe<K, V>(e: Entry<K, V> | undefined): string {
  return e === undefined ? 'none' : `${String(e.key)}`;
}

function swap<A, B>(p: Pair<A, B>): string {
  return `${String(p.second)},${String(p.first)}`;
}

function len<K extends string, V>(e: Entry<K, V>): number {
  return e.key.length;
}

console.log(show({ key: 'a', value: 1 }));
const k: string = keyOf({ key: 'kk', value: 2 });
console.log(k, k.length, keyOf({ key: 3, value: 'x' }) + 1);
console.log(cast({ key: 'a', value: true }, 'x'), kind({ key: 'a', value: new Box('b') }), kind({ key: 1, value: null }));
console.log(outer({ key: 'o', value: 4 }));
console.log(same({ key: 'a', value: 1 }, 'a'), same({ key: 'a', value: 1 }, 'b'));
console.log(workaround({ key: 'w', value: five }, 'w', six), workaround({ key: 'w', value: five }, 'v', five));
console.log(keys([{ key: 'x', value: 1 }, { key: 'y', value: 2 }]), maybe(undefined), maybe({ key: 'm', value: 0 }));
console.log(swap({ first: 1, second: 'two' }), len({ key: 'four', value: 0 }));
