// Object types whose field a bounded type parameter types, beside a shape bound: a class bound (`V extends Base`), a
// function literal's shape-bound parameter, and a generic class method's, each built from the value and read back.
class Base {
  constructor(public name: string) {}
  tag(): string {
    return `<${this.name}>`;
  }
}

class Leaf extends Base {
  leaf = true;
}

interface Slot<V extends Base> {
  item?: V;
}

function tagged<V extends Base>(v: V): string {
  interface Holder {
    item: V;
  }
  const h: Holder = { item: v };
  const s: Slot<V> = { item: v };
  return `${h.item.tag()} ${s.item?.name ?? 'none'} ${h.item === v}`;
}

const arrow = <V extends { name: string }>(v: V): string => {
  interface Holder {
    item?: V;
  }
  const h: Holder = { item: v };
  return h.item?.name ?? 'none';
};

class Shelf {
  put<V extends { name: string }>(v: V): string {
    type Held = { held: V; at: number };
    const h: Held = { held: v, at: 1 };
    return `${h.held.name}@${h.at}`;
  }
}

console.log(tagged(new Leaf('l')), tagged(new Base('b')));
console.log(arrow({ name: 'a' }), new Shelf().put({ name: 's' }));
