// A generic class's type parameter bound to a primitive (`T extends string`): its field read through the primitive's
// members, beside a method's own type parameter bound to one.
class Tag<T extends string> {
  constructor(public name: T) {}

  shout(): string {
    return this.name.toUpperCase() + this.name.length;
  }

  with<U extends string>(u: U): string {
    return u.repeat(2) + this.name.charAt(0);
  }
}

class Meter<N extends number> {
  constructor(readonly value: N) {}

  label(): string {
    const v: number = this.value;
    return this.value.toFixed(1) + '/' + (v * 2);
  }
}

const t = new Tag('tag');
console.log(t.shout(), t.with('w'), new Meter(2.5).label());
