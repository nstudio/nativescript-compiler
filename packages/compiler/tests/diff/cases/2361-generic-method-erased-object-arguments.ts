// Generic methods, static methods, arrow functions and function expressions whose type parameters their parameters name
// only as arguments of a generic object type, whose fields are held erased.
type Entry<K, V> = { key: K; value: V };

class Printer {
  constructor(private readonly sep: string) {}

  show<K, V>(e: Entry<K, V>): string {
    return `${String(e.key)}${this.sep}${String(e.value)}`;
  }

  keyOf<K, V>(e: Entry<K, V>): K {
    return e.key;
  }

  static label<K, V>(e: Entry<K, V>): string {
    return `[${String(e.key)}]`;
  }
}

class Store<T> {
  constructor(private readonly items: T[]) {}

  tagged<K>(e: Entry<K, T>): string {
    return `${String(e.key)}:${String(e.value)}:${this.items.length}`;
  }

  first<K>(e: Entry<K, T>, d: T): T {
    return this.items.length ? this.items[0] : (e.value ?? d);
  }
}

const arrow = <K, V>(e: Entry<K, V>): string => `${String(e.key)}->${String(e.value)}`;
const expr = function <K, V>(e: Entry<K, V>): string {
  return `${String(e.key)}~${String(e.value)}`;
};

const p = new Printer('=');
console.log(p.show({ key: 'a', value: 1 }), Printer.label({ key: 'b', value: 2 }));
const k: string = p.keyOf({ key: 'kk', value: 3 });
console.log(k, k.length);
const s = new Store<number>([7, 8]);
console.log(s.tagged({ key: 'c', value: 4 }), s.first({ key: 'd', value: 5 }, 0) + 1);
console.log(arrow({ key: 'e', value: 6 }), expr({ key: 'f', value: true }));
