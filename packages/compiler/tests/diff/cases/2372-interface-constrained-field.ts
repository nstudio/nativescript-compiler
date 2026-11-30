// A field typed by a type parameter bound to a declared interface (`V extends Named`), built from a generic function's
// value: a literal, a class instance with more members, and one a method of reads. The value stays the caller's.
interface Named {
  name: string;
}

class Person implements Named {
  constructor(
    public name: string,
    public age: number,
  ) {}
  greet(): string {
    return `hi ${this.name}`;
  }
}

interface Box<V extends Named> {
  value: V;
  spare?: V;
}

function describe<V extends Named>(v: V): string {
  interface Holder {
    item?: V;
  }
  const h: Holder = { item: v };
  const box: Box<V> = { value: v };
  box.spare = h.item;
  return `${h.item?.name ?? 'none'} ${box.value.name.length} ${box.spare === v}`;
}

function back<V extends Named>(v: V): V {
  interface Holder {
    item: V;
  }
  const h: Holder = { item: v };
  return h.item;
}

const ann = new Person('ann', 30);
console.log(describe({ name: 'lit' }), describe(ann));
const got = back(ann);
console.log(got === ann, got.greet(), got.age, back({ name: 'x' }).name);
