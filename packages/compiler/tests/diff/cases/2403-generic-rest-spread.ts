// Spread arguments into a rest parameter typed by its function's own type parameter: arrays after or among other
// arguments, and fixed-length tuples whose elements also fill the parameters before the rest.
function count<V>(...xs: V[]): number {
  return xs.length;
}

function firstOr<V>(d: V, ...xs: V[]): V {
  return xs.length ? xs[0] : d;
}

const arr = [1, 2];
const empty: number[] = [];
const strs: string[] = ['p', 'q'];
console.log(count(...arr), count(1, ...arr), count(...arr, 3, ...arr), count(...empty), firstOr(0, ...arr), firstOr('z', ...strs));
console.log(firstOr(9, ...empty) / 2, firstOr(0, ...arr) / 2, firstOr('z', ...strs, 'r').toUpperCase());
const pair: [number, number] = [5, 6];
const one: [string] = ['o'];
const r = firstOr(...pair);
console.log(r + 1, firstOr(...one), count(...one), firstOr(...one).length);
