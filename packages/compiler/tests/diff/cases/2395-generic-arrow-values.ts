// Generic arrow functions and function expressions held in constants, called with strings, numbers, arrays and object
// types: their type parameters named whole (`d: V`), in an array (`xs: V[]`), as the result, and beside a type parameter
// of the function around them.
type Box<V> = { value: V };

const same = <V>(b: Box<V>, d: V): boolean => b.value === d;
const unbox = <V>(b: Box<V>): V => b.value;
const first = <V>(xs: V[]): V => xs[0];
const orElse = <V>(v: V | undefined, d: V): V => v ?? d;
const pair = function <A, B>(a: A, b: B): string {
  return `${String(a)}/${String(b)}`;
};
const differs = function <V>(b: Box<V>, d: V): boolean {
  return b.value !== d;
};

function around<T>(t: T): string {
  const inner = <V>(v: V, w: T): string => `${String(v)}:${String(w)}`;
  return inner(1, t) + ' ' + inner('s', t);
}

console.log(same({ value: 'a' }, 'a'), same({ value: 3 }, 4), differs({ value: true }, false));
console.log(unbox({ value: 'u' }).toUpperCase(), unbox({ value: 2 }) + 1, first([3, 4]) * 2, first(['x', 'y']).length);
console.log(orElse<string>(undefined, 'd'), orElse(5, 6), pair('p', 7), around(true));
const words = ['a', 'bb'].map((w) => unbox({ value: w })).join('+');
console.log(words, [1, 2].map((n) => same({ value: n }, 2)).join(','));
