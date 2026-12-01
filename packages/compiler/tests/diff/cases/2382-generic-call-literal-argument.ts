// An object literal a generic function's call infers its type parameter from, where the call's context wants a named
// object type for it: the function's result a generic class of it, or the parameter itself, and a generic class's
// construction given to a generic function's parameter.
type Entry<K, V> = { key: K; value: V };

class Holder<T> {
  constructor(public item: T) {}
}

function wrap<T>(x: T): Holder<T> {
  return new Holder(x);
}

function same<T>(x: T): T {
  return x;
}

function pair<T>(a: T, b: T): T[] {
  return [a, b];
}

function show<K, V>(h: Holder<Entry<K, V>>): string {
  return `${String(h.item.key)}=${String(h.item.value)}`;
}

const w: Holder<Entry<string, number>> = wrap({ key: 'w', value: 1 });
console.log(w.item.key, w.item.value + 1);
const s: Entry<string, number> = same({ key: 's', value: 2 });
console.log(s.key, s.value);
const ps: Entry<string, number>[] = pair({ key: 'p', value: 3 }, { key: 'q', value: 4 });
console.log(ps.map((e) => e.key + e.value).join(','));
console.log(show(new Holder({ key: 'g', value: 5 })), show(wrap({ key: 'h', value: true })));
