// A function's type parameter bound to a primitive (`V extends string`, `N extends number`, `K extends keyof T & string`):
// its value's methods and properties read as the primitive's, beside one bound to a union of literals (`'small' | 'large'`)
// and to `boolean`, which TypeScript reads as their bound.
function shout<V extends string>(v: V): string {
  return v.toUpperCase() + v.length + v.charAt(0);
}

function fixed<N extends number>(n: N): string {
  return n.toFixed(2) + ':' + (n * 2 + n) + ':' + (n > 1);
}

interface Person {
  name: string;
  city: string;
}

function padded<T extends object, K extends keyof T & string>(o: T, k: K): string {
  return k.padStart(6, '.') + '=' + Object.keys(o).length;
}

function field<K extends keyof Person>(k: K): string {
  return k.toUpperCase();
}

function size<S extends 'small' | 'large'>(s: S): string {
  return s.toUpperCase() + s.length;
}

function said<B extends boolean>(b: B): string {
  return (b ? 'yes' : 'no') + !b;
}

const p: Person = { name: 'a', city: 'b' };
console.log(shout('hi'), fixed(1.5), fixed(0.25));
console.log(padded(p, 'name'), field('city'), size('small'), said(true), said(false));
