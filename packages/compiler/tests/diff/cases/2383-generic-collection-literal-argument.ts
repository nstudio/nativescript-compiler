// Object literals a Map's, Set's or array's construction infers its type arguments from, where the construction's
// context wants a named object type for them.
type Entry<K, V> = { key: K; value: V };

interface Point {
  x: number;
  y: number;
}

const m: Map<string, Entry<string, number>> = new Map([
  ['a', { key: 'm', value: 6 }],
  ['b', { key: 'n', value: 7 }],
]);
m.set('c', { key: 'o', value: 8 });
console.log(m.size, m.get('a')!.value, [...m.values()].map((e) => e.key).join(''));
const s: Set<Point> = new Set([{ x: 1, y: 2 }]);
s.add({ x: 3, y: 4 });
console.log([...s].map((p) => p.x + p.y).join(','));
const a: Array<Entry<string, number>> = Array.of({ key: 'r', value: 9 });
console.log(a[0].key, a[0].value);
