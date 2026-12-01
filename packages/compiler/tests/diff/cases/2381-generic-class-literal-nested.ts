// Object literals a generic class's construction infers its type argument from, in an array the construction is given,
// in a construction given to another, and constructions held in an array, where the context wants a named object type.
// An app interface the literal's shape conforms to is not the one wanted.
type Entry<K, V> = { key: K; value: V };

interface Plain {
  key: string;
  value: number;
}

class Holder<T> {
  constructor(public item: T) {}
}

function total(h: Holder<Entry<string, number>[]>): number {
  return h.item.reduce((s, e) => s + e.value, 0);
}

const hs: Holder<Entry<string, number>>[] = [new Holder({ key: 'a', value: 1 }), new Holder({ key: 'b', value: 2 })];
console.log(hs.map((x) => `${x.item.key}${x.item.value}`).join(','));
const nested: Holder<Holder<Entry<string, number>>> = new Holder(new Holder({ key: 'n', value: 3 }));
console.log(nested.item.item.key, nested.item.item.value);
const list: Holder<Entry<string, number>[]> = new Holder([
  { key: 'c', value: 4 },
  { key: 'd', value: 5 },
]);
list.item.push({ key: 'e', value: 6 });
console.log(list.item.length, total(list), total(new Holder([{ key: 'f', value: 7 }])));
const plain: Holder<Plain> = new Holder({ key: 'p', value: 8 });
console.log(plain.item.key, plain.item.value);
