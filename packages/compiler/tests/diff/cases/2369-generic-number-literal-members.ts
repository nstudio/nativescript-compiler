// Whole-number literals bound to the type parameter of a generic class, a generic method and a function value a generic
// function calls: JavaScript numbers, compared with and read back as the same values held erased.
type Box<V> = { value: V };

class Holder<V> {
  constructor(public held: V) {}
  is(b: Box<V>): boolean {
    return b.value === this.held;
  }
  or(d: V): V {
    return this.held ?? d;
  }
}

class Tools {
  same<V>(b: Box<V>, d: V): boolean {
    return b.value === d;
  }
  static read<V>(b: Box<V>, d: V): V {
    const v: V = b.value;
    return v ?? d;
  }
}

function same<V>(b: Box<V>, d: V): boolean {
  return b.value === d;
}

function apply<V>(f: (b: Box<V>, d: V) => boolean, v: V): boolean {
  return f({ value: v }, v);
}

const h = new Holder(3);
console.log(h.is({ value: 3 }), h.or(4) / 2, new Holder<number>(-2).is({ value: -2 }), new Holder(1 + 1).held / 4);
console.log(new Tools().same({ value: 3 }, 3), Tools.read({ value: 5 }, 5) / 2, new Tools().same<number>({ value: 0 }, 0));
console.log(same({ value: 3 }, 3), same<number>({ value: (6) }, 6), apply((b, d) => b.value === d, 3), apply<number>((b, d) => b.value === d, 8));
