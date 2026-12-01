// Rest parameters of methods typed by the method's own type parameter or its generic class's, called with arguments,
// with none, from inside the class, and from a generic function forwarding its own rest.
class Box {
  count<V>(...xs: V[]): number {
    return xs.length;
  }
  firstOr<V>(d: V, ...xs: V[]): V {
    return xs.length ? xs[0] : d;
  }
  static last<V>(d: V, ...xs: V[]): V {
    return xs.length ? xs[xs.length - 1] : d;
  }
}

class Bag<T> {
  items: T[] = [];
  add(...xs: T[]): number {
    this.items.push(...xs);
    return this.items.length;
  }
  addMapped<U>(f: (u: U) => T, ...us: U[]): number {
    for (const u of us) this.items.push(f(u));
    return this.items.length;
  }
  touch(): number {
    return this.add();
  }
}

function count<V>(...xs: V[]): number {
  return xs.length;
}

function forward<W>(d: W, ...ws: W[]): string {
  return `${count(...ws)} ${count(d, ...ws)} ${count<W>()} ${count()}`;
}

const b = new Box();
console.log(b.count(1, 2), b.count('a'), b.count(), b.firstOr(0, 3) / 2, b.firstOr('d', 'x'), b.firstOr(7) / 2);
console.log(Box.last(1, 2, 3) / 2, Box.last('d'), Box.last({ k: 1 }, { k: 2 }).k);
const bag = new Bag<number>();
console.log(bag.add(), bag.add(1, 2), bag.addMapped((s: string) => s.length, 'ab', 'c'), bag.addMapped((s: string) => s.length), bag.touch(), bag.items.join());
const words = new Bag<string>();
console.log(words.add('x'), words.add(), words.items[0].toUpperCase());
console.log(forward(1, 2, 3), forward('a'), forward({ k: 1 }, { k: 2 }));
