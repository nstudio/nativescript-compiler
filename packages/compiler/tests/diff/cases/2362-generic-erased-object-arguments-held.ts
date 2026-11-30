// Generic functions whose type parameters their parameters name only as arguments of a generic object type, held and
// called in other ways: as values, recursively, async, with a `this` of the type, and nested in another object type or
// a class's type argument.
type Entry<K, V> = { key: K; value: V };
type Tree<T> = { value: T; children: Tree<T>[] };

class Holder<T> {
  constructor(readonly held: T) {}
}

function show<K, V>(e: Entry<K, V>): string {
  return `${String(e.key)}=${String(e.value)}`;
}

function keysOf<K, V>(es: Entry<K, V>[]): K[] {
  return es.map((e) => e.key);
}

function depth<T>(t: Tree<T>): number {
  return 1 + t.children.reduce((m, c) => Math.max(m, depth(c)), 0);
}

function total<T>(t: Tree<T>, f: (v: T) => number): number {
  return f(t.value) + t.children.reduce((s, c) => s + total(c, f), 0);
}

async function load<K, V>(e: Entry<K, V>): Promise<string> {
  await null;
  return `loaded ${String(e.key)}`;
}

function described<K, V>(this: Entry<K, V>, prefix: string): string {
  return `${prefix}${String(this.key)}`;
}

function unwrap<K, V>(h: Holder<Entry<K, V>>): string {
  return show(h.held);
}

const tree: Tree<number> = { value: 1, children: [{ value: 2, children: [{ value: 3, children: [] }] }, { value: 4, children: [] }] };
const entries: Entry<string, number>[] = [
  { key: 'a', value: 1 },
  { key: 'b', value: 2 },
];
const f = show;
const ks: string[] = keysOf(entries);
console.log(entries.map(show).join(' '), f({ key: 'c', value: true }), ks.join('+'), ks[0].toUpperCase());
console.log(depth(tree), total(tree, (v) => v * 10));
console.log(described.call({ key: 'd', value: 0 }, '#'), unwrap(new Holder(entries[1])));
load({ key: 'l', value: 2 }).then((s) => console.log(s));
