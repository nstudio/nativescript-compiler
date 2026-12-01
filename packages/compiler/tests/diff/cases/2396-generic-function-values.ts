// Generic functions and methods taken as values: given to a generic function, held in a typed or untyped constant,
// handed to `map`, and declared inside another function.
type Box<V> = { value: V };

function apply<V>(f: (b: Box<V>, d: V) => boolean, b: Box<V>, d: V): boolean {
  return f(b, d);
}
function eq<V>(b: Box<V>, d: V): boolean {
  return b.value === d;
}
function wrap<V>(v: V): V[] {
  return [v];
}
function unbox<V>(b: Box<V>): V {
  return b.value;
}

class Cmp {
  constructor(readonly tag: string) {}
  eq<V>(b: Box<V>, d: V): boolean {
    return b.value === d;
  }
}

function local(): string {
  function twice<V>(v: V): V[] {
    return [v, v];
  }
  const f: (n: number) => number[] = twice;
  return f(4).join('|') + ' ' + ['q'].map(twice)[0].join('|');
}

const held: (b: Box<string>, d: string) => boolean = eq;
const untyped = eq;
const c = new Cmp('c');

console.log(apply(eq, { value: 'x' }, 'y'), apply(eq, { value: 1 }, 1), apply(c.eq, { value: 'z' }, 'z'));
console.log(held({ value: 's' }, 's'), untyped({ value: 2 }, 3));
console.log([1, 2].map(wrap).length, [5].map(wrap)[0][0] + 1, [{ value: 'a' }].map((b) => unbox(b)).join(','));
console.log(local());
