// Object literals a generic class's construction infers its type argument from, under other contexts: one that may be
// undefined, one that wants a type with an optional field the literal leaves out, a generic function's own type
// parameters, and none at all, where the literal keeps its own shape.
type Entry<K, V> = { key: K; value: V };

interface Tagged {
  name: string;
  tag?: string;
}

class Holder<T> {
  constructor(public item: T) {}
}

function maybe(h?: Holder<Entry<string, number>>): string {
  return h ? `${h.item.key}${h.item.value}` : 'none';
}

function entryOf<K, V>(key: K, value: V): Holder<Entry<K, V>> {
  return new Holder({ key, value });
}

let later: Holder<Entry<string, number>> | undefined;
later = new Holder({ key: 'l', value: 1 });
console.log(maybe(new Holder({ key: 'm', value: 2 })), maybe(), later.item.key);
const t: Holder<Tagged> = new Holder({ name: 't' });
t.item.tag = 'x';
console.log(t.item.name, t.item.tag);
const e = entryOf('k', 3);
console.log(e.item.key, e.item.value);
const free = new Holder({ key: 'free', value: 4, extra: true });
console.log(free.item.key, free.item.value, free.item.extra);
