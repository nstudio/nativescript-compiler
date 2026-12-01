// An object literal a generic class's construction infers its type argument from, where the construction's context
// wants a named object type as that argument: given as an argument, held in a typed variable or field, and returned.
type Entry<K, V> = { key: K; value: V };

class Holder<T> {
  constructor(public item: T) {}
}

function unwrap(h: Holder<Entry<string, number>>): number {
  return h.item.value;
}

function make(key: string): Holder<Entry<string, number>> {
  return new Holder({ key, value: key.length });
}

class Owner {
  held: Holder<Entry<string, number>> = new Holder({ key: 'f', value: 5 });
}

console.log(unwrap(new Holder({ key: 'h', value: 9 })));
const h: Holder<Entry<string, number>> = new Holder({ key: 'v', value: 1 });
h.item = { key: 'w', value: h.item.value + 1 };
console.log(h.item.key, h.item.value);
const m = make('four');
console.log(m.item.key, m.item.value, unwrap(m));
const o = new Owner();
console.log(o.held.item.key, unwrap(o.held));
console.log(unwrap(new Holder<Entry<string, number>>({ key: 'x', value: 3 })));
