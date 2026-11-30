// Object types declared inside a generic function that name its type parameters: an interface, an alias of a type
// literal naming two, one naming a constrained parameter, a method's held nullable, and a method's naming its class's.
function wrap<T>(v: T): string {
  interface Box {
    value: T;
    label: string;
  }
  const box: Box = { value: v, label: 'box' };
  const boxes: Box[] = [box, { value: v, label: 'again' }];
  const unwrap = (b: Box): T => b.value;
  return boxes.map((b) => `${b.label}=${String(unwrap(b))}`).join(',');
}

function pairs<K, V>(keys: K[], values: V[], fill: V): string {
  type Entry = { key: K; value: V };
  const out: Entry[] = keys.map((key, i) => ({ key, value: i < values.length ? values[i] : fill }));
  return out.map((e) => `${String(e.key)}:${String(e.value)}`).join(' ');
}

function ids<T extends { id: number }>(items: T[]): number {
  interface Ranked {
    item: T;
    rank: number;
  }
  const ranked: Ranked[] = items.map((item, rank) => ({ item, rank }));
  return ranked.reduce((sum, r) => sum + r.item.id * (r.rank + 1), 0);
}

class Store {
  first<T>(items: T[], fallback: T): T {
    interface Found {
      item: T;
      at: number;
    }
    let found: Found | null = null;
    for (let i = 0; i < items.length && !found; i++) found = { item: items[i], at: i };
    return found ? found.item : fallback;
  }
}

class Queue<T> {
  constructor(private items: T[]) {}
  peek(): string {
    type Head = { head: T | undefined; size: number };
    const h: Head = { head: this.items[0], size: this.items.length };
    return `${String(h.head)}/${h.size}`;
  }
}

console.log(wrap(1), wrap('a'), wrap(true));
console.log(new Queue(['x', 'y']).peek(), new Queue<number>([]).peek());
console.log(pairs(['a', 'b', 'c'], [1, 2], 0));
console.log(ids([{ id: 2 }, { id: 5 }]));
console.log(new Store().first([3, 4], 0), new Store().first<string>([], 'none'));
