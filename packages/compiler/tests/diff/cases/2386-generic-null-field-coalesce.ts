// A null read where a type parameter's optional is held: an erased field typed `V | null` holding null, and a
// `T | undefined` parameter given null through its type argument. `??` falls back for either.
type Cell<V> = { value: V | null };
interface Slot<V> {
  value?: V | null;
}

function cellOr<V>(c: Cell<V>, d: V): V {
  return c.value ?? d;
}
function slotOr<V>(s: Slot<V>, d: V): V {
  return s.value ?? d;
}
function inner<T>(v: T | undefined, d: T): T {
  return v ?? d;
}

class Holder<T> {
  constructor(public v: T | null) {}
  or(d: T): T {
    return this.v ?? d;
  }
}

console.log(cellOr<string>({ value: null }, 'd'), cellOr({ value: 'a' }, 'b'), cellOr<number>({ value: null }, 2));
console.log(slotOr<string>({ value: null }, 'd'), slotOr<string>({}, 'd'), slotOr({ value: 'a' }, 'b'));
console.log(inner<string | null>(null, 'd'), inner<number>(undefined, 2), inner('a', 'b'));
console.log(new Holder<string>(null).or('d'), new Holder('a').or('b'));
